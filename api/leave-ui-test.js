/**
 * leave-ui-test.js - the Annual Leave screen, driven in a real browser.
 * ===========================================================================
 *
 * NEEDS A RUNNING SERVER.
 *
 *     terminal 3:   npm start        (or the TVL-EAS task, already running)
 *     terminal 2:   node leave-ui-test.js
 *
 * ---------------------------------------------------------------------------
 * WHAT THIS IS FOR, AND WHAT leave-test.js ALREADY COVERS
 * ---------------------------------------------------------------------------
 *
 * leave-test.js has 92 assertions on the rules and needs nothing running.
 * It proves the arithmetic. It cannot prove that the arithmetic reaches
 * the screen, which is a different thing and has gone wrong three times
 * on this feature already:
 *
 *   - the screen opened on 2026, a year with no rows that was not even in
 *     its own year picker;
 *   - the panel showed a projection for a row nobody had typed, so a
 *     September joiner read "Earned Leave -1 of 0" on an empty record;
 *   - the employee table printed row totals as "taken", so a person whose
 *     half-days had spilled showed allowed 10, taken 9, left 0 - three
 *     numbers that do not add up, on a table whose job is to add up.
 *
 * Every one of those was correct arithmetic displayed wrongly, and no
 * amount of testing leave.js would have caught any of them.
 *
 * ---------------------------------------------------------------------------
 * IT WRITES TO THE REAL DATABASE, AND CLEANS UP AFTER ITSELF
 * ---------------------------------------------------------------------------
 *
 * There is no test year to hide in: the year picker offers the first
 * recorded year onwards, so a suite working in 2099 could not navigate
 * there. It works in the real year and removes what it made.
 *
 * THREE THINGS KEEP THAT HONEST:
 *
 *   1  Every row it writes carries MARK in its remarks, so anything left
 *      behind is findable and obviously not somebody's real leave.
 *   2  It sweeps MARK rows BEFORE it starts, so a crashed earlier run
 *      cannot leave figures that make this one disagree with itself.
 *   3  It sweeps again in a finally, and then CHECKS THE TOTALS CAME BACK
 *      to what they were before it ran. That last assertion is the one
 *      that matters: a suite that quietly leaves 36 rows of invented
 *      leave on 36 real colleagues is worse than no suite.
 *
 * And nothing is asserted as an absolute. Every figure is a delta from the
 * baseline read at the start, because this runs against a database with
 * real leave in it and "casual leave left is 19" is true for about a day.
 */

require('dotenv').config();

const auth = require('./auth');
const db = require('./db');
const leave = require('./leave');

const BASE = process.env.TEST_BASE_URL || 'http://localhost:3000';

/* On every row this suite writes. Nothing else in the system uses it. */
const MARK = '__leave-ui-test__';

/* Thrown to stop early without skipping the cleanup. See where it is
   thrown for why a plain `return` there hangs the process. */
const BAIL = '__leave-ui-stop__';

let pass = 0, fail = 0;

function check(name, ok, detail) {
  if (ok) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (detail !== undefined ? '   ' + detail : '')); }
}

function near(a, b) { return Math.abs(Number(a) - Number(b)) < 0.001; }


/* =========================================================================
   TALKING TO THE SERVER DIRECTLY
   =========================================================================
   Setting up and tearing down go straight to the API rather than through
   the screen. Driving the form to create the fixture would mean a failure
   in the form showing up as a failure in everything after it, and the
   first thing to break would hide the rest.
*/
async function api(token, method, path, body) {
  const res = await fetch(BASE + path, {
    method: method,
    headers: Object.assign({ Authorization: 'Bearer ' + token },
                           body ? { 'Content-Type': 'application/json' } : {}),
    body: body ? JSON.stringify(body) : undefined
  });
  let data = null;
  try { data = await res.json(); } catch (e) { /* not JSON */ }
  return { code: res.status, body: data };
}

/** Removes every row this suite has ever written, in any year. */
async function sweep(token, year) {
  let removed = 0;
  for (const y of [year, year + 1]) {
    const got = await api(token, 'GET', '/api/leave/rows?year=' + y);
    const mine = ((got.body && got.body.rows) || [])
      .filter(function (r) { return String(r.remarks || '').indexOf(MARK) !== -1; });

    /* Batches first and once each, so a 36-row batch is one call. */
    const batches = {};
    const singles = [];
    mine.forEach(function (r) {
      if (r.batch === null) singles.push(r); else batches[r.batch] = true;
    });
    for (const b of Object.keys(batches)) {
      const out = await api(token, 'POST', '/api/leave/delete', { batch: Number(b) });
      if (out.body && out.body.ok) removed += out.body.removed;
    }
    for (const r of singles) {
      const out = await api(token, 'POST', '/api/leave/delete', { id: r.id });
      if (out.body && out.body.ok) removed += out.body.removed;
    }
  }
  return removed;
}

/**
 * An account that may open the screen, and one that may not.
 *
 * READ FROM THE DATABASE rather than written here, because which two
 * people hold leave_access is a fact about the machine this runs on and
 * not something a test file should decide. A hard-coded id would also put
 * a real employee number in the repository.
 */
async function whoCanAndCannot() {
  const can = await db.query(
    'SELECT employee_id, role FROM account WHERE leave_access AND leave_manage ' +
    ' ORDER BY employee_id LIMIT 1');
  const cannot = await db.query(
    'SELECT employee_id, role FROM account WHERE NOT leave_access ORDER BY employee_id LIMIT 1');
  return { can: can[0] || null, cannot: cannot[0] || null };
}


/* =========================================================================
   DRIVING THE PAGE
   ========================================================================= */
async function openLeave(page, token) {
  await page.goto(BASE + '/leave.html');
  await page.evaluate(function (t) { sessionStorage.setItem('easToken', t); }, token);
  await page.goto(BASE + '/leave.html');
  await page.waitForTimeout(1800);
}

/** Everything the suite reads off the screen, in one pass. */
function readScreen() {
  const txt = function (sel) {
    const el = document.querySelector(sel);
    return el ? el.textContent.replace(/\s+/g, ' ').trim() : '';
  };
  return {
    year: (document.getElementById('lvYear') || {}).value || '',
    summaryTitle: txt('#lvSumTitle'),
    caps: Array.prototype.slice.call(document.querySelectorAll('.lv-cap'))
      .map(function (c) {
        return {
          name: c.querySelector('.lv-cap-n').textContent.trim(),
          value: c.querySelector('.lv-cap-v').textContent.replace(/\s+/g, ' ').trim(),
          fill: (c.querySelector('.lv-cap-t > i') || {}).style
                  ? c.querySelector('.lv-cap-t > i').style.width : ''
        };
      }),
    chartBars: document.querySelectorAll('#lvMonths rect').length,
    chartSvg: !!document.querySelector('#lvMonths svg'),
    chartBusiest: Array.prototype.slice.call(
        document.querySelectorAll('#lvMonths text'))
      .map(function (t) { return t.textContent; })
      .filter(function (t) { return /Busiest/.test(t); })[0] || '',
    /*
      EVERY WORD IN THE CHART, not only the busiest-month line.

      chartBusiest filters for /Busiest/, so on a year with nothing
      approved in it - which is every year until somebody records some
      leave - it is the empty string, and the empty-state message the
      chart DOES draw was thrown away before anything could look at it.
      The assertion below then failed on a chart that was working.
    */
    chartText: Array.prototype.slice.call(
        document.querySelectorAll('#lvMonths text'))
      .map(function (t) { return t.textContent; }).join(' | '),
    counts: Array.prototype.slice.call(document.querySelectorAll('.lv-count'))
      .map(function (c) {
        return c.querySelector('.lv-count-l').textContent.trim() + '=' +
               c.querySelector('.lv-count-n').textContent.replace(/\s+/g, ' ').trim();
      }),
    /*
      WHAT THE FOUR COUNTED TILES WERE ACTUALLY PAINTED, in both the
      places they appear - the summary card and the person's panel -
      next to the surface each sits on. Read from the computed style
      and not from the stylesheet, because the fault being guarded
      against is a tile that is invisible on screen, and a rule that is
      present but overridden leaves the stylesheet looking right.
    */
    paint: (function () {
      /*
        THE SURFACE BEHIND A TILE IS NOT ITS PARENT.

        Both wrappers are transparent - the colour comes from the card
        several levels up - so comparing a tile with its parent
        compared transparent with transparent and called the distance
        zero whatever the tiles looked like. This climbs until it finds
        something actually painted, which is what the eye compares the
        tile against.
      */
      const behind = function (el) {
        let n = el ? el.parentElement : null;
        while (n) {
          const c = getComputedStyle(n).backgroundColor;
          if (c && !/rgba\(0, 0, 0, 0\)|transparent/.test(c)) return c;
          n = n.parentElement;
        }
        return getComputedStyle(document.body).backgroundColor;
      };
      const look = function (sel) {
        const els = Array.prototype.slice.call(document.querySelectorAll(sel));
        return els.map(function (t) {
          const cs = getComputedStyle(t);
          return { flat: cs.backgroundColor, accent: cs.borderTopColor };
        }).concat(els.length ? [{ host: behind(els[0]) }] : []);
      };
      return { summary: look('.lv-count'), panel: look('.lv-chip-ct') };
    })(),
    /*
      THE IDENTITY BAND ON THE PANEL.

      It replaces the employee-wise table that used to sit above the form -
      sixteen columns of every person's allowance, used and left, which was
      the workbook's Annual Summary sheet reproduced whole. It was removed
      on request, because this panel answers the same question one person
      at a time and spells the half-day spill out instead of leaving three
      columns to be subtracted in your head.

      The table's assertions move here rather than disappearing: the three
      figures still have to balance, and they still have to agree with the
      meters underneath them.
    */
    /*
      THE FIGURES AND THE PREVIEW, READ SEPARATELY.

      They used to be the same thing on screen, which is the whole of the
      bug the assertions below exist for: the panel swapped its figures
      for the projection the moment the form was touched, so the card
      showed a day spent against a row that did not exist. The test can
      only tell them apart if it reads them apart.
    */
    /*
      There were TWO "figs" keys in this object, seventeen lines apart.
      The first built strings, the second objects, and being the same key
      in the same literal the second simply won - so the string reader
      had never run, and no assertion had ever read what it returned.
      A reader nothing reads is worse than none: it reads like coverage.
    */
    peek: ((document.querySelector('.lv-peek') || {}).textContent || '')
      .replace(/\s+/g, ' ').trim(),
    /* each "Earned Leave 16 -> 13" in the band, taken apart */
    moves: Array.prototype.slice.call(document.querySelectorAll('.lv-move'))
      .map(function (m) {
        const n = m.querySelectorAll('b');
        return { name: (m.textContent || '').split(/\d/)[0].trim(),
                 from: Number((n[0] || {}).textContent),
                 to: Number((n[1] || {}).textContent) };
      }),
    idName: txt('.lv-id-nm'),
    idSub: txt('.lv-id-sub'),
    figs: Array.prototype.slice.call(document.querySelectorAll('.lv-fig'))
      .map(function (f) {
        return {
          label: f.querySelector('span').textContent.trim(),
          n: Number(f.querySelector('b').textContent.replace(/[^\d.-]/g, '')),
          neg: f.classList.contains('is-neg'),
          big: f.classList.contains('is-big')
        };
      }),
    ledgerRows: document.querySelectorAll('#lvLedger tbody tr').length,
    batchRows: document.querySelectorAll('tr.lv-batch').length,
    kidRows: document.querySelectorAll('tr.lv-kid').length,
    ledgerCount: txt('#lvCount'),
    panelTitle: txt('#lvPanelTitle'),
    panelFollow: txt('#lvFollow'),
    /* what the picker in the card heading currently says */
    panelPick: (function () {
      const sel = document.getElementById('lvFilter');
      if (!sel || sel.selectedIndex < 0) return '';
      return (sel.options[sel.selectedIndex].textContent || '').trim();
    })(),
    meters: Array.prototype.slice.call(document.querySelectorAll('.lv-meter'))
      .map(function (m) {
        /*
          BOTH FIGURES ARE READ BY NAME, NOT BY PLACE.

          .lv-meter-v held the remainder, then the amount spent, then
          the remainder again. The first of those swaps renamed nothing
          here, so three assertions went on subtracting with the wrong
          number - one of them "casual is used up, and the meter shows
          nothing left", which read the 10 of an untouched allowance as
          a 0 and passed.

          A field named for what it meant one version ago is the most
          expensive kind of stale, because everything still runs. So
          neither number is taken from the position it happens to be
          in: the breakdown line names them both, and whichever one is
          large is read from the heading as `headline`.
        */
        const brk = m.querySelector('.lv-meter-brk').textContent
                      .replace(/\s+/g, ' ').trim();
        const bit = function (word) {
          const hit = new RegExp(word + '\\s+(-?[\\d.]+)').exec(brk);
          return hit ? hit[1] : '';
        };
        const headline = m.querySelector('.lv-meter-v').textContent.trim();
        const taken = bit('Taken');
        return {
          name: m.querySelector('.lv-meter-n').textContent.trim(),
          headline: headline,
          spent: taken !== '' ? taken : headline,
          left: taken !== '' ? headline : bit('Left'),
          of: m.querySelector('.lv-meter-of').textContent.replace(/[^\d.]/g, ''),
          neg: m.querySelector('.lv-meter-v').classList.contains('is-neg'),
          brk: brk
        };
      }),
    panelHasFollowButton: !!document.querySelector('[data-follow]'),
    note: txt('#lvNote'),
    preview: txt('#lvPreview'),
    previewTiles: Array.prototype.slice.call(
        document.querySelectorAll('.lv-prev-tile'))
      .map(function (t) {
        return t.querySelector('b').textContent.trim() + ' ' +
               t.querySelector('span').textContent.trim();
      }),
    previewChips: Array.prototype.slice.call(
        document.querySelectorAll('.lv-prev-who .lv-chip'))
      .map(function (c) { return c.textContent.trim(); }),
    previewWarnings: Array.prototype.slice.call(
        document.querySelectorAll('#lvPreview .lv-note.is-warn'))
      .map(function (n) { return n.textContent.replace(/\s+/g, ' ').trim(); }),
    addLabel: txt('#lvAdd'),
    qtyLabel: txt('#lvQtyLab'),
    empIsBulk: (document.getElementById('lvEmp') || { className: '' })
                 .className.indexOf('lv-bulk') !== -1,
    reportButtons: document.querySelectorAll('.report-btn').length,
    navLeaveVisible: !!document.querySelector(
      '.nav-item[data-view="leave"]:not([hidden])'),
    /*
      A MISSING ELEMENT IS NOT A SHOWN ONE.

      These read `!(el || {}).hidden`, and on a page with no #page at all
      that is !undefined, which is true - so a 404 served instead of
      leave.html reported the screen as open, and the bail-out below never
      fired. Absent and visible are different answers.
    */
    signinShown: !!document.getElementById('signinCard') &&
                 !document.getElementById('signinCard').hidden,
    signinWhy: ((document.getElementById('signinWhy') || {}).textContent || '').trim(),
    pageExists: !!document.getElementById('page'),
    pageShown: !!document.getElementById('page') &&
               !document.getElementById('page').hidden
  };
}

const look = function (page) { return page.evaluate(readScreen); };


async function main() {
  let chromium;
  try { chromium = require('playwright').chromium; }
  catch (e) {
    console.error('\n  Playwright is not installed here.\n');
    process.exit(1);
  }

  /*
    IS THERE A SERVER AND A DATABASE AT ALL.

    Both of these were a stack trace before: a stopped PostgreSQL came out
    as ECONNREFUSED from inside pg-pool, and a stopped server as a failed
    fetch. Neither names the thing to go and start, and this suite needs
    both running - so it says which one is missing before it does
    anything else.
  */
  let health = null;
  try {
    health = await fetch(BASE + '/api/health');
  } catch (e) {
    console.error('');
    console.error('  No server is answering on ' + BASE + '.');
    console.error('  ' + String(e && e.message || e));
    console.error('');
    console.error('  It runs as a scheduled task, not from a terminal:');
    console.error('');
    console.error('      schtasks /query /tn "TVL-EAS"     is it there');
    console.error('      schtasks /run   /tn "TVL-EAS"     start it');
    console.error('');
    process.exit(1);
  }

  /*
    A 503 FROM /api/health IS THE DATABASE, NOT THE SERVER, and the first
    version of this said "no server is answering - answered 503", which
    blames the one thing that is demonstrably working. The server answered;
    it answered that it cannot reach PostgreSQL.
  */
  if (health.status === 503) {
    console.error('');
    console.error('  The server is running, but it cannot reach PostgreSQL.');
    console.error('');
    console.error('  Start the PostgreSQL service, then try again. Nothing');
    console.error('  on the dashboard works until it is up, so this is not');
    console.error('  a fault in the leave screen.');
    console.error('');
    process.exit(1);
  }
  if (!health.ok) {
    console.error('');
    console.error('  ' + BASE + '/api/health answered ' + health.status + '.');
    console.error('  Something is wrong with the server itself; its log is');
    console.error('  api/eas.log.');
    console.error('');
    process.exit(1);
  }

  let who;
  try {
    who = await whoCanAndCannot();
  } catch (e) {
    console.error('');
    console.error('  The database would not answer.');
    console.error('  ' + String(e && e.message || e));
    console.error('');
    console.error('  Check PGHOST, PGPORT and PGDATABASE in api/.env, and');
    console.error('  that the PostgreSQL service is running.');
    console.error('');
    try { await db.pool.end(); } catch (x) { /* going anyway */ }
    process.exit(1);
  }

  if (!who.can) {
    console.error('');
    console.error('  No account has leave_access, so there is nothing to drive.');
    console.error('  Run db/25-leave.sql, or tick somebody on the Accounts screen.');
    console.error('');
    await db.pool.end();
    process.exit(1);
  }

  const token = auth.signToken(who.can.employee_id, who.can.role);
  const outsider = who.cannot
    ? auth.signToken(who.cannot.employee_id, who.cannot.role) : '';

  /*
    =======================================================================
    PRE-FLIGHT: ASK THE API BEFORE OPENING A BROWSER
    =======================================================================

    THE FIRST RUN OF THIS SUITE ON ANOTHER MACHINE FAILED AND COULD NOT SAY
    WHY, and that was a fault in the suite rather than bad luck.

    When the screen does not open, every page in this system does the same
    thing: it hides #page and shows the sign-in card. Which is EXACTLY what
    an account correctly refused for having no leave access does. So the
    refusal assertion passed, the "gets the screen" assertion failed, and
    the forty assertions after it failed too because there was no screen to
    read - then selectOption sat on a hidden <select> for thirty seconds
    and the run died in a stack trace.

    Twenty failures and a hang, for one cause, and none of them named it.

    So: one HTTP call first, with the same token the browser will use. It
    cannot be ambiguous, every status means something different, and each
    one has a different fix - which is what gets printed instead of a wall
    of red.
  */
  const flight = await api(token, 'GET', '/api/leave/boot');
  if (flight.code !== 200) {
    const why = (flight.body && flight.body.error) || '(no message)';
    console.error('');
    console.error('  The account this suite drives cannot open the screen.');
    console.error('');
    console.error('    account      ' + who.can.employee_id +
                  '  (' + who.can.role + ', leave_access is true)');
    console.error('    GET /api/leave/boot   ' + flight.code);
    console.error('    the server said       ' + why);
    console.error('');

    if (flight.code === 401) {
      console.error('  401 means the server did not accept the token this');
      console.error('  suite signed, and the usual cause is that the two are');
      console.error('  not reading the same JWT_SECRET. The running server');
      console.error('  loaded api/.env when it STARTED - so if .env has been');
      console.error('  edited since, restart it:');
      console.error('');
      console.error('      schtasks /end /tn "TVL-EAS"');
      console.error('      schtasks /run /tn "TVL-EAS"');
    } else if (flight.code === 403) {
      console.error('  403 means the server read account.leave_access as');
      console.error('  false for this id, while this suite read it as true a');
      console.error('  moment ago. That is two different databases: check');
      console.error('  PGDATABASE and PGPORT in api/.env against the one you');
      console.error('  ran db/25-leave.sql in.');
    } else if (flight.code === 404) {
      /*
        TWO DIFFERENT CAUSES WEAR THE SAME 404, and telling somebody to
        restart when the file on disk is the old one sends them round the
        loop a second time. The file is right here; read it and say which.
      */
      let onDisk = null;
      try {
        onDisk = require('fs')
          .readFileSync(require('path').join(__dirname, 'server.js'), 'utf8')
          .indexOf("'/api/leave/boot'") !== -1;
      } catch (e) { /* cannot read it; fall through to saying both */ }

      console.error('  404 means the running server has no /api/leave/boot.');
      console.error('');
      if (onDisk === true) {
        console.error('  api/server.js ON DISK DOES have the route, so the');
        console.error('  file is current and the RUNNING PROCESS is old. It');
        console.error('  is a scheduled task, not npm start, and it holds');
        console.error('  whatever it loaded when it started:');
        console.error('');
        console.error('      schtasks /end /tn "TVL-EAS"');
        console.error('      schtasks /run /tn "TVL-EAS"');
        console.error('');
        console.error('  If it still says 404 after that, something else is');
        console.error('  answering on this port - check the task actually');
        console.error('  points at ' + __dirname);
      } else if (onDisk === false) {
        console.error('  AND NEITHER DOES api/server.js ON DISK, so restarting');
        console.error('  will change nothing. The file itself is an older');
        console.error('  copy: save the server.js that was sent with the');
        console.error('  leave screen over it, THEN restart:');
        console.error('');
        console.error('      schtasks /end /tn "TVL-EAS"');
        console.error('      schtasks /run /tn "TVL-EAS"');
      } else {
        console.error('  Check api/server.js contains /api/leave/boot. If it');
        console.error('  does, restart the task; if not, save the newer file');
        console.error('  over it first.');
      }
    } else {
      console.error('  A 500 is the server itself failing. The reason is in');
      console.error('  its log - api/eas.log - at the end.');
      console.error('');
      console.error('  If it mentions a column that does not exist, the');
      console.error('  migration has not been run: open db/25-leave.sql in');
      console.error('  pgAdmin as postgres and press F5.');
    }
    console.error('');
    await db.pool.end();
    process.exit(1);
  }

  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1500, height: 1200 } });

  /*
    TEN SECONDS, NOT THIRTY. Playwright's default meant one hidden <select>
    held the run for half a minute and then ended it in a stack trace. The
    bail-out above should make this unreachable; this is what happens when
    it is not.
  */
  page.setDefaultTimeout(10000);

  const noise = [];
  page.on('pageerror', function (e) { noise.push('pageerror: ' + e.message); });
  /*
    A 401 OR 403 IS NOT PAGE NOISE. Chrome logs every non-2xx response as
    a console error, and this suite deliberately loads the screen as an
    account that may not have it - the refusal is the assertion, and the
    browser complaining about it is the page working.

    Anything else, including a 500, still counts.
  */
  page.on('console', function (m) {
    const text = m.text();
    if (m.type() !== 'error') return;
    if (/favicon|drive\.google/.test(text)) return;
    if (/status of 40[13]/.test(text)) return;
    /*
      A 404 IS WATCHED ON THE RESPONSE INSTEAD, because Chrome's console
      text for one does not say WHICH address failed - it is the same
      sentence for a missing stylesheet and a colleague with no
      photograph on file. Forgiving it here would forgive both; the
      listener below has the URL and can tell them apart.
    */
    if (/status of 404/.test(text)) return;
    noise.push(text);
  });

  /*
    A MISSING PHOTOGRAPH IS AN ANSWER, NOT A FAULT.

    The identity band asks /api/team/photo for whoever it is showing
    without knowing whether there is one - the alternative is a round
    trip before the panel can be drawn at all - and the <img> takes
    itself off when the answer is no, leaving the initials that were
    always underneath it. On a directory of test people that is a 404
    every time the panel redraws.

    Narrow on purpose, and stricter than what it replaces: every other
    404 is recorded WITH ITS ADDRESS, so a stylesheet that stops being
    served now names itself instead of adding one more anonymous line.
  */
  page.on('response', function (res) {
    if (res.status() !== 404) return;
    const url = res.url();
    if (/\/api\/team\/photo\//.test(url)) return;
    if (/favicon/.test(url)) return;
    noise.push('404 ' + url);
  });

  let year = 0;
  let baseline = null;
  let swept = 0;

  try {
    console.log('');
    console.log('  leave-ui');

    /* which year the screen opens on is the server's decision, not ours */
    const boot = await api(token, 'GET', '/api/leave/boot');
    year = boot.body.year;

    swept = await sweep(token, year);
    if (swept) console.log('  (swept ' + swept + ' rows left by an earlier run)');

    const before = await api(token, 'GET', '/api/leave/summary?year=' + year);
    baseline = before.body;

    // =====================================================================
    console.log('');
    console.log('  Who may open it');
    // =====================================================================
    /*
      THE FIRST THING WORTH PROVING. Everything else on this screen is
      everybody's leave, and it is on one page behind one flag.
    */
    if (outsider) {
      await openLeave(page, outsider);
      const shut = await look(page);
      check('AN ACCOUNT WITHOUT LEAVE ACCESS IS NOT SHOWN THE SCREEN',
            !shut.pageShown, 'the page was visible to ' + who.cannot.employee_id);
      check('  and is told why rather than being left on a blank page',
            shut.signinShown, JSON.stringify(shut).slice(0, 120));
      check('  and the sidebar does not offer it either',
            !shut.navLeaveVisible);
    } else {
      console.log('  .. every account has leave access on this machine, so the');
      console.log('     refusal cannot be driven here');
    }

    await openLeave(page, token);
    const s0 = await look(page);
    check('AN ACCOUNT WITH IT GETS THE SCREEN',
          s0.pageShown && !s0.signinShown,
          s0.signinWhy || 'the page stayed hidden with nothing said');
    check('  and the sidebar shows Annual Leave',
          s0.navLeaveVisible);

    /*
      AND STOP HERE IF IT DID NOT.

      Every assertion below reads something off a screen that is not
      there, so carrying on turns one cause into forty failures and then
      hangs: selectOption on a hidden <select> waits thirty seconds before
      it gives up, and the run ends in a stack trace rather than a result.

      The pre-flight above makes this nearly unreachable - the API already
      answered 200 with this very token - so if it does happen the fault
      is in the page rather than in the server, and the sentence on the
      sign-in card is the thing worth reading.
    */
    if (!s0.pageShown || !s0.pageExists) {
      console.log('');
      console.log('  The screen did not open, so the rest was not run.');
      if (!s0.pageExists) {
        console.log('  There is no #page on it at all, so what came back was');
        console.log('  not leave.html - check api/public/leave.html is there.');
      }
      console.log('  The API answered 200 for this account a moment ago, so');
      console.log('  this is the page and not the server.');
      if (s0.signinWhy) console.log('  The card says: ' + s0.signinWhy);
      if (noise.length) {
        console.log('  The browser also reported:');
        noise.slice(0, 4).forEach(function (n) { console.log('    ' + n); });
      }
      /*
        THROWN, NOT RETURNED, and the difference is a hung process.

        A `return` here runs the finally below and then returns from
        main() - which skips browser.close(), db.pool.end() and the exit
        after it. Chromium and the connection pool both stay open, nothing
        tells node it is finished, and the run that was supposed to stop
        early instead stops never. It was caught by the bail-out working
        perfectly and the command not coming back.

        The sentinel is swallowed by the catch below, so the finally
        sweeps and everything after the block runs as it does on any other
        path.
      */
      throw new Error(BAIL);
    }

    // =====================================================================
    console.log('');
    console.log('  It opens on a year that can hold rows');
    // =====================================================================
    /*
      THE YEAR IT OPENS ON IS THE YEAR WE ARE IN.

      Two different faults, a year apart, and the fix for the first
      caused the second.

      It once opened on a year BEFORE the record began - no rows,
      none possible, not even in the picker - so the screen looked
      broken on its first load. That was fixed by clamping up to
      FIRST_YEAR, which was 2027 while the record was still going to
      start there.

      Then HR's 2026 export went in and the clamp became the fault:
      through the whole of 2026 the screen opened on an empty 2027
      while the year holding the data sat one choice away. Picking it
      worked and refreshing threw it away, which reads as the data
      vanishing - which is how it was reported.

      So: never before the record starts, AND the year we are actually
      in whenever the record covers it. Both, because either one alone
      is a fault that has already happened.
    */
    const thisYear = new Date().getFullYear();
    check('THE YEAR IT OPENS ON IS NOT BEFORE THE RECORD STARTS',
          Number(s0.year) >= leave.FIRST_YEAR,
          s0.year + ' vs first year ' + leave.FIRST_YEAR);

    /*
      NO ESCAPE HATCH ON THIS ONE, AND THAT IS THE WHOLE POINT.

      It was first written as "today is before the record starts, OR
      the screen opened on today" - which reads as careful and is
      useless: putting FIRST_YEAR back to 2027 makes the first half
      true and the check passes while the bug is present, because the
      bug IS that the record is said to start after today. The clause
      meant to tolerate the one case was the clause that hid it.

      So it is split in two and both halves must hold. The record has
      to cover the year we are in - it does, HR's 2026 export is in it
      - and the screen has to open there.

      ONE THING THIS CANNOT SEE, said out loud rather than left for
      somebody to assume otherwise: while FIRST_YEAR and the current
      year are the same number, a default of "always FIRST_YEAR" and a
      default of "today, but never before FIRST_YEAR" give the same
      answer, so this cannot tell them apart. It will in January.
    */
    check('THE RECORD COVERS THE YEAR WE ARE IN',
          leave.FIRST_YEAR <= thisYear,
          'the record is said to start in ' + leave.FIRST_YEAR +
          ', and we are in ' + thisYear);
    check('  AND THE SCREEN OPENS ON THAT YEAR, not on the start of the record',
          Number(s0.year) === thisYear,
          'opened on ' + s0.year + ', today is in ' + thisYear);
    check('  and the picker is showing that same year',
          Number(s0.year) === year, s0.year + ' vs ' + year);
    check('  and the summary heading names it',
          s0.summaryTitle.indexOf(String(year)) !== -1, s0.summaryTitle);

    // =====================================================================
    console.log('');
    console.log('  The summary and its graph');
    // =====================================================================
    check('three capacity bars, one per allowance',
          s0.caps.length === 3,
          s0.caps.map(function (c) { return c.name; }).join(','));
    check('  and they are the three with a limit, in order',
          s0.caps.map(function (c) { return c.name; }).join('|') ===
            'Earned Leave|Casual Leave|Sick Leave',
          s0.caps.map(function (c) { return c.name; }).join('|'));
    /* every() over an empty list is true, so the count has to be part of
       the claim - otherwise this passes when there are no bars at all. */
    check('  each saying how much is left of how much',
          s0.caps.length === 3 &&
          s0.caps.every(function (c, i) {
            return /left of/.test(c.value) || (!i && / taken/.test(c.value)); }),
          JSON.stringify(s0.caps.map(function (c) { return c.value; })));

    /*
      THIS ENDED IN `|| s0.chartBars === 0`, which made it a sentence that
      is true however many bars there are - including none, on a page that
      never loaded. It passed on a blank screen, which is the one time it
      needed to fail.

      What it means: there is an <svg>, and it either has bars or says why
      it has none.
    */
    check('THE MONTH CHART IS DRAWN, not left as an empty box',
          s0.chartSvg &&
          (s0.chartBars > 0 || /Nothing approved/.test(s0.chartText)),
          'svg ' + s0.chartSvg + ', ' + s0.chartBars + ' bars, "' +
          s0.chartText + '"');

    /*
      AND IT IS DRAWN THE WAY A CHART SHOULD BE.

      It was twelve thick saturated columns, each with its own total
      printed over it, sharing a legend that belonged to the bars on
      the other side of the card - a legend that also carried a "Still
      available" swatch meaning nothing here.

      A number over every column is a number over none: the eye has
      nothing to land on because everything is shouting equally. So
      the busiest month keeps its figure and the rest do not, the bars
      are thin, and the chart carries its own legend naming the three
      series - identity must never be colour alone.

      Checked on what was PAINTED. "The code says 16" is not the
      question; a chart is read, so the width is read back off the
      mark.
    */
    /*
      THE CHART IS GIVEN SOMETHING TO DRAW FIRST.

      These checks sat behind "if there are any bars", and on a fresh
      year there are none - so all four skipped in silence and the
      suite reported them as neither passed nor failed, which from the
      outside looks exactly like a chart that was checked. A guard that
      turns a check off is worse than no check, because it also claims
      somebody looked.

      Three months, three types, so the stacking, the legend and the
      single label all have something to be true about. Taken out again
      below.
    */
    const chartWho = (await api(token, 'GET', '/api/leave/people'))
      .body.people.filter(function (p) { return p.active; })[0];
    const CHART_MARK = MARK + ' chart';
    if (chartWho) {
      for (const [when, type, qty] of [[s0.year + '-03-09', 'EL', 4],
                                       [s0.year + '-05-18', 'CL', 3],
                                       [s0.year + '-11-11', 'SL', 2],
                                       [s0.year + '-11-23', 'CL', 2]]) {
        await api(token, 'POST', '/api/leave/add', {
          employeeId: chartWho.employee_id, dateFrom: when, leaveType: type,
          qty: qty, status: 'Approved', remarks: CHART_MARK });
      }
      await page.reload();
      await page.waitForTimeout(1800);
    }
    const drew = await page.evaluate(function () {
      return document.querySelectorAll('#lvMonths rect').length;
    });

    const chart = await page.evaluate(function () {
      const bars = Array.prototype.slice.call(
        document.querySelectorAll('#lvMonths rect'));
      const texts = Array.prototype.slice.call(
        document.querySelectorAll('#lvMonths text'));
      return {
        widths: bars.map(function (r) { return Number(r.getAttribute('width')); })
          .filter(function (w, i, a) { return a.indexOf(w) === i; }),
        bold: texts.filter(function (t) {
          return t.getAttribute('font-weight') === '700'; })
          .map(function (t) { return t.textContent; }),
        legend: texts.map(function (t) { return t.textContent; })
          .filter(function (t) { return /^(Earned|Casual|Sick)$/.test(t); }),
        swatches: bars.filter(function (r) {
          return r.getAttribute('width') === '9'; }).length,
        titled: bars.filter(function (r) {
          return !!r.querySelector('title'); }).length
      };
    });

    check('  AND IT HAS SOMETHING TO DRAW, so the checks below mean something',
          drew > 0, drew + ' marks');
    if (drew > 0) {
      check('  THE BARS ARE THIN, not blocks',
            chart.widths.length > 0 &&
            Math.max.apply(null, chart.widths) <= 18,
            JSON.stringify(chart.widths));
      /*
        One bold figure, and the bold month name under it - two, not
        twelve. Counted rather than matched on text, because the point
        is how MANY are shouting.
      */
      check('  AND ONLY THE BUSIEST MONTH IS LABELLED, not all twelve',
            chart.bold.length <= 2, JSON.stringify(chart.bold));
      check('  and the chart carries its own legend for the series drawn',
            chart.legend.length >= 1 &&
            chart.legend.length === chart.swatches,
            JSON.stringify(chart.legend) + ', ' + chart.swatches + ' swatch(es)');
      check('  and every segment can be hovered for its figure',
            chart.titled > 0, chart.titled + ' of ' + s0.chartBars);
    }

    /*
      AND THE OLD SHARED LEGEND IS GONE. Each allowance bar carries its
      own name in the column beside it, so three of its four swatches
      repeated what was already on the line - and with the chart
      carrying a legend of its own, the card was showing the same three
      colours twice a few centimetres apart.
    */
    /* the rows planted for the chart, taken out again */
    if (chartWho) {
      for (const r of (await api(token, 'GET', '/api/leave/rows?year=' + s0.year))
             .body.rows.filter(function (r) {
               return String(r.remarks || '').indexOf(CHART_MARK) !== -1; })) {
        await api(token, 'POST', '/api/leave/delete', { id: r.id });
      }
      const over = (await api(token, 'GET', '/api/leave/rows?year=' + s0.year))
        .body.rows.filter(function (r) {
          return String(r.remarks || '').indexOf(CHART_MARK) !== -1; }).length;
      check('  and the rows planted for it are gone again', over === 0,
            over + ' left behind');
      await page.reload();
      await page.waitForTimeout(1800);
    }

    check('  and the allowance bars have no legend, because they are ' +
          'labelled directly',
          (await page.evaluate(function () {
            return document.querySelectorAll('.lv-legend').length;
          })) === 0);

    /*
      THE WORDS IN A COLUMN, THE BARS ON A SCALE.

      The heading used to be dragged to its own bar's width so each
      figure stopped where its bar stopped - three lines of text ending
      at three ragged places, which reads as a rendering fault. Only
      the track is proportional now, so the three rails share a left
      edge and the figures share a column.
    */
    const caps = await page.evaluate(function () {
      return Array.prototype.slice.call(document.querySelectorAll('.lv-cap'))
        .map(function (c) {
          const rail = c.querySelector('.lv-cap-rail');
          const track = c.querySelector('.lv-cap-t');
          const fig = c.querySelector('.lv-cap-v');
          const lab = c.querySelector('.lv-cap-lab');
          return {
            railL: rail ? Math.round(rail.getBoundingClientRect().left) : null,
            figL: fig ? Math.round(fig.getBoundingClientRect().left) : null,
            labR: lab ? Math.round(lab.getBoundingClientRect().right) : null,
            trackR: track ? Math.round(track.getBoundingClientRect().right) : null,
            h: track ? Math.round(track.getBoundingClientRect().height) : null,
            pctInBar: !!(track && track.querySelector('.lv-cap-p'))
          };
        });
    });
    const oneLeft = function (k) {
      return caps.every(function (c) { return c[k] === caps[0][k]; });
    };
    /*
      SIDE BY SIDE, NOT STACKED, and that is the half this missed.

      The first version asked only that the three rails shared a left
      edge and the three figures shared one. Collapse the grid to
      display:block and both are still true - everything lines up at
      the container's left edge, stacked vertically, and the layout
      this check exists to defend is gone.

      Equal left edges say the rows agree with each other. What they
      do not say is that the label and the bar are on the same LINE,
      which is the whole arrangement: a column of words, then a scale.
      So that is asked too.
    */
    check('THE THREE ALLOWANCE BARS SHARE A LEFT EDGE AND A COLUMN',
          caps.length === 3 && oneLeft('railL') && oneLeft('figL'),
          JSON.stringify(caps.map(function (c) {
            return c.railL + '/' + c.figL; })));
    check('  AND THE BAR SITS BESIDE ITS LABEL, not under it',
          caps.length === 3 && caps.every(function (c) {
            return c.railL !== null && c.labR !== null && c.railL >= c.labR;
          }),
          JSON.stringify(caps.map(function (c) {
            return 'label ends ' + c.labR + ', rail starts ' + c.railL; })));
    check('  and only the TRACKS are ragged, which is the scale',
          caps.length === 3 &&
          caps.map(function (c) { return c.trackR; })
            .filter(function (v, i, a) { return a.indexOf(v) === i; }).length > 1,
          JSON.stringify(caps.map(function (c) { return c.trackR; })));
    check('  and the track is thin, with the percentage out of it',
          caps.length === 3 && caps.every(function (c) {
            return c.h !== null && c.h <= 14 && !c.pctInBar; }),
          JSON.stringify(caps.map(function (c) {
            return c.h + (c.pctInBar ? ' (label inside)' : ''); })));

    /*
      AND IT SAYS WHICH MONTH IS BUSIEST once there is anything to be
      busiest. Separated from the assertion above because the two are
      different claims and the empty year satisfies only one of them -
      rolling them together is what hid the fault.
    */
    if (s0.chartBars > 0) {
      check('  and it calls out the busiest month',
            /Busiest month/.test(s0.chartBusiest), s0.chartBusiest);
    } else {
      check('  and on a year with nothing in it, it says so',
            /Nothing approved/.test(s0.chartText), s0.chartText);
    }

    check('FOUR COUNTERS FOR THE FOUR TYPES WITH NO ALLOWANCE',
          s0.counts.length === 4, JSON.stringify(s0.counts));
    /*
      THE PANEL'S CHIPS, NOT THE SUMMARY'S TILES. The tiles print the full
      name and never had this fault; the chips are narrow and print the
      short one, and the short one used to be built by stripping " Leave"
      and swapping "Arrival" for "Late" - which turns Late Arrival into
      "Late Late". Checking the tiles for it passes whatever the chips say.
    */
    const chips = await page.evaluate(function () {
      return Array.prototype.slice.call(
          document.querySelectorAll('.lv-chip-ct span'))
        .map(function (x) { return x.textContent.trim(); });
    });
    check('FOUR CHIPS ON THE PANEL FOR THE COUNTED TYPES',
          chips.length === 4, JSON.stringify(chips));
    check('  NAMED PROPERLY - not "Late Late", which string surgery produced',
          chips.indexOf('Late') !== -1 && chips.indexOf('Late Late') === -1,
          JSON.stringify(chips));
    check('  and the summary tiles name them in full',
          s0.counts.length === 4 &&
          s0.counts.join(',').indexOf('Late Arrival') !== -1,
          JSON.stringify(s0.counts));

    // =====================================================================
    console.log('');
    console.log('  The identity band carries the Annual Summary figures');
    // =====================================================================
    /*
      THE EMPLOYEE-WISE TABLE IS GONE, ON REQUEST. It was the workbook's
      Annual Summary sheet printed for all 36 people at once, sitting
      directly above a panel that answers the same question one person at
      a time and in more detail. Its assertions did not go with it: every
      one of them is about arithmetic that still has to hold, so they are
      made here instead, on the band at the top of the panel.
    */
    check('THE BAND NAMES THE PERSON THE PANEL IS SHOWING',
          s0.idName.length > 0 && s0.idName === s0.panelPick,
          'band "' + s0.idName + '" vs picker "' + s0.panelPick + '"');
    /*
      THE YEAR AS ITS OWN FIELD, not anywhere in the line.

      The first version of this asked whether the year appeared in the
      sub-line at all, and the sub-line ends with the joining date - so
      "20990005 . ABAP . joined 2027-09-01" satisfied a test for "2027"
      with the year field deleted. Taking the line apart on its separator
      and looking for a field that IS the year cannot be fooled that way.
    */
    const subParts = s0.idSub.split(/\s*\u00b7\s*/).map(function (x) {
      return x.trim();
    });
    check('  and carries their employee id and the year, each as its own field',
          subParts.some(function (x) { return /^\d{8}$/.test(x); }) &&
          subParts.indexOf(String(year)) !== -1,
          JSON.stringify(subParts));

    const figOf = function (label) {
      const hit = s0.figs.filter(function (f) {
        return f.label.replace('CL + SL ', '').replace(/^left$/, 'days left') ===
               label; })[0];
      return hit ? hit.n : NaN;
    };
    check('THREE FIGURES: days left, used, allowance',
          s0.figs.length === 3 &&
          !isNaN(figOf('days left')) && !isNaN(figOf('used')) &&
          !isNaN(figOf('allowance')),
          JSON.stringify(s0.figs));

    /*
      AND EXACTLY ONE OF THEM IS THE BIG ONE, AND IT IS THE REMAINDER.

      This has now been both ways round: the remainder, then the amount
      used, then the remainder again, each time at the request of the
      person whose screen it is. The assertion is not here to defend
      one of those choices - it is here so that WHICHEVER is chosen,
      the panel and the status card cannot quietly disagree, and the
      meters below cannot lead with the other one.

      Checked by CLASS and not by position, because the fault being
      guarded against is the wrong number being the loud one, which
      survives any amount of reordering. The count matters as much as
      the label: two big figures, or none, is the same bug.
    */
    const bigFig = s0.figs.filter(function (f) { return f.big; });
    check('  and the big one - the only one most people read - is "days left"',
          bigFig.length === 1 && /^(days|CL \+ SL) left$/.test(bigFig[0].label),
          JSON.stringify(s0.figs.map(function (f) {
            return (f.big ? 'BIG ' : '') + f.label; })));

    /*
      THE ASSERTION THE TABLE EXISTED FOR. It printed each type's ROW
      TOTAL as "taken" once, so anybody whose half-days had spilled showed
      allowed 10, taken 9, left 0 - three numbers that do not add up on a
      thing whose whole job is to add up. The same subtraction is on
      screen here, so the same check is made here.
    */
    /* an earned leave nobody knows the size of is in used and nowhere else */
    const openEl = s0.meters.filter(function (m) { return !m.of; })
      .reduce(function (n, m) {
        return n + Number(String(m.left).replace(/[^\d.-]/g, '')); }, 0);
    check('THEY BALANCE: allowance - used = days left',
          near(figOf('allowance') - figOf('used') + openEl, figOf('days left')),
          figOf('allowance') + ' - ' + figOf('used') + ' != ' +
          figOf('days left'));

    /*
      AND THEY AGREE WITH THE METERS BENEATH THEM. The band is a separate
      sum over the same lines, so a fault in either one shows up as a
      disagreement. Guarded on there being meters at all: "the three
      totals match the sum of no meters" is satisfied by 0 === 0.
    */
    const meterSum = s0.meters.filter(function (m) { return m.of; }).reduce(function (a, m) {
      return { allowed: a.allowed + Number(m.of),
               left: a.left + Number(String(m.left).replace(/[^\d.-]/g, '')) };
    }, { allowed: 0, left: 0 });
    /*
      THE FOUR COUNTED TILES ARE VISIBLE, IN BOTH PLACES THEY APPEAR.

      Half-day, Late, Early and LWP were a cream gradient with a cream
      border on a cream card - the only thing between a tile and its
      background was a one-pixel line a shade off it, so the four read
      as one blank strip and the figures in them were missed. They are
      the only record of lateness anybody has, and they were the least
      visible thing on the screen.

      Asked of the PAINTED colours, not the stylesheet, and asked in
      both places, because they are styled by one shared rule and the
      way that breaks is one of the two selectors ceasing to match -
      which leaves the other looking perfectly correct.
    */
    /*
      "A DIFFERENT COLOUR" IS NOT "A DIFFERENT SHADE", and the first
      version of this check could not tell them apart.

      It summed the per-channel distance and asked for 18. The cream
      tile the complaint was about scores 30 against the cream card -
      comfortably over - because three small differences add up to a
      number that looks like a real one. Putting the cream back left
      this passing, which is how it was found.

      What separates them is WARMTH, red against blue. Cream on cream
      is warm on warm: +19 against +12, a gap of 7. Slate on cream is
      -11 against +12, a gap of 23. So both are asked for: a real
      distance AND a real change of warmth. Any colour genuinely
      different from the warm page clears both, in either direction -
      this does not insist the tiles be blue, only that they not be
      another shade of the page they sit on.
    */
    const rgbOf = function (c) {
      const m = /(\d+)\D+(\d+)\D+(\d+)/.exec(c || '');
      return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
    };
    const gapOf = function (a, b) {
      const x = rgbOf(a), y = rgbOf(b);
      if (!x || !y) return -1;
      return Math.abs(x[0] - y[0]) + Math.abs(x[1] - y[1]) + Math.abs(x[2] - y[2]);
    };
    /* red minus blue: how warm a colour is, as a single number */
    const warmGap = function (a, b) {
      const x = rgbOf(a), y = rgbOf(b);
      if (!x || !y) return -1;
      return Math.abs((x[0] - x[2]) - (y[0] - y[2]));
    };
    ['summary', 'panel'].forEach(function (where) {
      const all = (s0.paint || {})[where] || [];
      const tiles = all.filter(function (t) { return !t.host; });
      const host = (all.filter(function (t) { return t.host; })[0] || {}).host;
      if (!tiles.length) {
        check('the four counted tiles on the ' + where + ' stand out from it',
              false, '(no tiles found - the selector has stopped matching)');
        return;
      }
      const gap = gapOf(tiles[0].flat, host);
      const warm = warmGap(tiles[0].flat, host);
      check('THE COUNTED TILES ON THE ' + where.toUpperCase() +
            ' STAND OUT FROM IT, not cream on cream',
            tiles.length === 4 && gap >= 18 && warm >= 15,
            tiles.length + ' tile(s), tile ' + tiles[0].flat + ' vs ' +
            host + ', distance ' + gap + ', warmth gap ' + warm);
      const acc = tiles.map(function (t) { return t.accent; });
      check('  and each of the four has its own accent colour',
            acc.length === 4 &&
            acc.filter(function (a, i) { return acc.indexOf(a) === i; })
              .length === 4,
            JSON.stringify(acc));
    });

    /*
      AND THE METERS LEAD WITH THE SAME QUANTITY THE BAND DOES.

      This is the check that survives the next change of mind. Which
      number is the big one has now been reversed twice, and each time
      the risk was not the choice but doing it in one place and not the
      other - a headline counting down over rows counting up, so the
      reader works out which is which on every line.

      Expressed without naming either: the big figure on a meter and
      the big figure in the band carry the same meaning, so the meter's
      breakdown must spell out the OTHER one. Band leads with the
      remainder, so each meter prints "Taken"; lead with the amount
      used instead and they must print "Left". Either is fine. One of
      each is the bug.
    */
    const bigLabel = (bigFig[0] || {}).label;
    const wantWord = / left$/.test(bigLabel) ? 'Taken' : 'Left';
    const outOfStep = s0.meters.filter(function (m) {
      return m.of && m.brk.indexOf(wantWord) === -1;
    });
    check('  AND THE METERS LEAD WITH THE SAME FIGURE THE BAND DOES',
          s0.meters.length === 3 && outOfStep.length === 0,
          'band leads with "' + bigLabel + '", so each meter should spell ' +
          'out "' + wantWord + '": ' +
          JSON.stringify(outOfStep.map(function (m) { return m.brk; })));

    /*
      AND EACH METER BALANCES ON ITS OWN.

      The two sums above can cancel a fault out: a day counted against
      earned instead of casual leaves both totals right and both of the
      per-type figures wrong. This asks each meter the same question
      separately - spent plus left is the allowance - which no
      cancellation can satisfy.
    */
    const offBalance = s0.meters.filter(function (m) {
      return m.of && !near(Number(m.spent) + Number(m.left), Number(m.of));
    });
    check('  and each meter balances on its own: used + left = allowance',
          s0.meters.length === 3 && offBalance.length === 0,
          offBalance.length ? JSON.stringify(offBalance)
                            : s0.meters.length + ' meters');

    check('  and the meters add up to them',
          s0.meters.length === 3 &&
          near(meterSum.allowed, figOf('allowance')) &&
          near(meterSum.left, figOf('days left')),
          s0.meters.length + ' meters, ' + JSON.stringify(meterSum) +
          ' vs ' + JSON.stringify(s0.figs));

    /*
      THE HEADS AND THEIR BUTTONS, NAMED RATHER THAN COUNTED.

      This read "there is one table left on the screen, so there is one
      of each" and checked the number 1. Everybody arrived, the number
      became 2, and the message was "2 report buttons" - which says
      nothing about whether the new table is wired or the old one broke.

      A count cannot tell a missing data-report from a missing wiring
      call, and it cannot tell a table arriving from a table breaking
      either. So the set is named: every head that offers a download is
      one we meant to offer, every one we meant to offer has its button,
      and the table that was taken out years ago is still gone.
    */
    // =====================================================================
    console.log('');
    console.log('  The order of the screen, and everybody on it');
    // =====================================================================
    /*
      THE ORDER IS PART OF THE DESIGN, so it is asserted like one.

      The screen was reordered around how the work is actually done: HR
      send one attendance file a month and it carries every figure, so
      the upload comes first and typing a row by hand comes last. Left
      unasserted, the next person to add a card would put it wherever
      the file happened to be convenient and nothing would say so.

      Read from the headings in document order, which is what a person
      scrolling sees - not from the ids, which can be reordered in the
      source without moving anything on screen.
    */
    const order = await page.evaluate(function () {
      return Array.prototype.slice.call(
          document.querySelectorAll('#view-leave .card-head'))
        .map(function (h) {
          /*
            THE TITLE, NOT THE NOTE BESIDE IT. Taking the first <span>
            got "HR's attendance file" for Monthly Data and "9 rows, 9
            entries" for the ledger, because on those cards the only
            span is the grey note. The note is dropped and whatever is
            left is the heading, whether it sits in a span of its own
            or as bare text.
          */
          const copy = h.cloneNode(true);
          Array.prototype.forEach.call(
            copy.querySelectorAll('.head-note'),
            function (n) { n.remove(); });
          return copy.textContent.replace(/\s+/g, ' ').trim().toLowerCase();
        });
    });
    /*
      THE UPLOAD IS A BUTTON BESIDE THE YEAR, as the workbook's is on
      Objectives, and its card is not there until a file is chosen. And
      every section has the same dark heading.
    */
    const looks = await page.evaluate(function () {
      const up = document.querySelector('.lv-up').getBoundingClientRect();
      const year = document.getElementById('lvYear').getBoundingClientRect();
      const lum = function (c) {
        const v = c.map(function (x) { x /= 255;
          return x <= .03928 ? x / 12.92 : Math.pow((x + .055) / 1.055, 2.4); });
        return .2126 * v[0] + .7152 * v[1] + .0722 * v[2]; };
      const bars = [].map.call(
        document.querySelectorAll('#view-leave .card-head'), function (h) {
          return getComputedStyle(h).backgroundImage.match(/rgb\([^)]+\)/g)
            .map(function (c) { return c.match(/\d+/g).map(Number); }); });
      return { beside: up.width > 0 && up.right <= year.left &&
                       Math.abs(up.top + up.bottom - year.top - year.bottom) < 6,
               card: document.getElementById('lvXCard').hidden,
               colours: new Set(bars.map(String)).size,
               worst: Math.min.apply(null, bars.map(function (b) {
                 return Math.min.apply(null, b.map(function (c) {
                   return 1.05 / (lum(c) + .05); })); })) };
    });
    check('THE FILE IS UPLOADED FROM BESIDE THE YEAR, with no card until then',
          looks.beside && looks.card, JSON.stringify(looks));
    check('EVERY SECTION HAS THE SAME GREEN HEADING, and white reads on it',
          looks.colours === 1 && looks.worst >= 4.5, JSON.stringify(looks));
    const starts = function (i, word) {
      return (order[i] || '').indexOf(word) === 0;
    };
    check('THE FILE IS FIRST, because sending one is the monthly job now',
          starts(0, 'monthly data'), JSON.stringify(order));
    check('  then the summary, then everybody, one row each',
          starts(1, 'leave summary') && starts(2, 'everybody'),
          JSON.stringify(order));
    check('  then one person in full, then the ledger',
          starts(3, 'individual status') && starts(4, 'leave transactions'),
          JSON.stringify(order));
    check('  AND RECORD A LEAVE IS LAST, for the days no file covers yet',
          starts(5, 'record a leave') && order.length === 6,
          JSON.stringify(order));

    /*
      AND IT IS STILL THERE. Moving a form to the bottom and deleting it
      look identical to any check that only reads the top of the screen,
      and the crosscheck cannot record a day taken this week - no file
      carries it until the month ends.
    */
    check('  and the form still works where it now sits',
          await page.evaluate(function () {
            const f = document.getElementById('lvAdd');
            const e = document.getElementById('lvEmp');
            return !!f && !f.disabled && !!e && e.options.length > 1;
          }));

    /*
      EVERYBODY, IN HR'S OWN COLUMNS.

      The point of this table is that it is the shape the file arrives
      in, so the columns are checked by name and in order. One renamed
      header is a person reading down the wrong column.
    */
    const ev = await page.evaluate(function () {
      const th = Array.prototype.slice.call(
        document.querySelectorAll('#lvEveryone thead th'));
      const rows = Array.prototype.slice.call(
        document.querySelectorAll('#lvEveryone tbody tr'));
      return {
        head: th.map(function (h) { return h.textContent.trim(); }),
        sortable: th.filter(function (h) { return h.dataset.sort; }).length,
        rows: rows.length,
        empty: rows.length === 1 && !!rows[0].querySelector('.empty'),
        cells: rows.length ? rows[0].children.length : 0,
        count: (document.getElementById('lvEvCount') || {}).textContent || ''
      };
    });
    check('EVERYBODY IS DRAWN IN THE COLUMNS OF HR\u2019S FILE',
          JSON.stringify(ev.head) === JSON.stringify(
            ['Employee', 'Section', 'E/L', 'C/L', 'S/L', 'Half-day',
             'LWOP', 'Late', 'Early', 'E/L allowance', 'Days used',
             'Days left']),
          JSON.stringify(ev.head));
    check('  with a row per person, not the empty placeholder',
          ev.rows > 0 && !ev.empty && ev.cells === ev.head.length,
          ev.rows + ' row(s), ' + ev.cells + ' cells against ' +
          ev.head.length + ' columns');
    check('  and it says how many people it is showing',
          /\d+\s+(of\s+\d+\s+)?people/.test(ev.count), ev.count);
    check('  and every column can be sorted by',
          ev.sortable === ev.head.length, ev.sortable + ' of ' + ev.head.length);

    /*
      THE FIGURES IN IT, AND NOT JUST THE HEADINGS OVER THEM.

      Everything above this reads the top of the table - the names of
      the columns, that there are rows under them, that the count says
      something. All of it passed with E/L showing the REMAINDER
      instead of the days taken, which is the one mistake that makes
      this table actively dangerous: a person checking an adopted file
      would read 16 against a column headed E/L and conclude the
      import had gone in.

      So the columns are tied to a meaning the row itself can check:
      the three allowance columns must add up to Days used, and Days
      used and Days left must add up to the allowance. Show the wrong
      quantity in any one of them and the row stops balancing.
    */
    const figures = await page.evaluate(function () {
      return Array.prototype.slice.call(
          document.querySelectorAll('#lvEveryone tbody tr'))
        .filter(function (r) { return !r.querySelector('.empty'); })
        .map(function (r) {
          const c = Array.prototype.slice.call(r.children)
            .map(function (x) { return Number(x.textContent.replace(/[^\d.-]/g, '')); });
          return { who: r.children[0].querySelector('b').textContent.trim(),
                   EL: c[2], CL: c[3], SL: c[4],
                   spent: c[10], left: c[11] };
        });
    });
    const wonky = figures.filter(function (r) {
      return Math.abs((r.EL + r.CL + r.SL) - r.spent) > 0.05;
    });
    check('AND THE THREE ALLOWANCE COLUMNS ADD UP TO DAYS USED',
          figures.length > 0 && wonky.length === 0,
          figures.length + ' row(s); off: ' + JSON.stringify(wonky.slice(0, 3)));

    /*
      AND IT WEARS THE SAME SKIN AS EVERY OTHER TABLE IN THE SYSTEM.

      This is a different page, with a stylesheet of its own, and this
      is the point of checking it here rather than only on the one
      table the skin was designed against: leave.css used to set its
      own warm cream stripe and its own hover, with ID selectors that
      outrank anything app.css says. So a skin that looked right on
      the objective table left these two tables untouched and nothing
      failed.

      THE NIL ZERO IS QUIET BY COLOUR AND NOT BY OPACITY. A faded cell
      fades the stripe behind it too, and a row of seven of them cuts
      a pale channel straight through the blue.
    */
    const evSkin = await page.evaluate(function () {
      const rows = Array.prototype.slice.call(
        document.querySelectorAll('#lvEveryone tbody tr'));
      const r = rows[1], c = getComputedStyle(r);
      const t = getComputedStyle(r.querySelector('td'));
      const rgb = t.backgroundColor.match(/[\d.]+/g).map(Number);
      const nil = document.querySelector('#lvEveryone td.lv-num.is-nil');
      return {
        even: t.backgroundColor, blueness: rgb[2] - rgb[0],
        odd: getComputedStyle(rows[0].querySelector('td')).backgroundColor,
        ring: getComputedStyle(r.children[0]).borderLeftColor,
        lift: c.transform, glow: c.boxShadow,
        nilOpacity: nil ? getComputedStyle(nil).opacity : null,
        nilColor: nil ? getComputedStyle(nil).color : null
      };
    });
    await page.hover('#lvEveryone tbody tr:nth-child(2)');
    await page.waitForTimeout(450);
    const evHover = await page.evaluate(function () {
      const r = document.querySelectorAll('#lvEveryone tbody tr')[1];
      const c = getComputedStyle(r);
      return { ring: getComputedStyle(r.children[0]).borderLeftColor,
               lift: c.transform, glow: c.boxShadow,
               radius: getComputedStyle(r.children[0]).borderTopLeftRadius };
    });
    await page.mouse.move(2, 2);

    check('AND IT WEARS THE SAME BLUE AND WHITE AS EVERY OTHER TABLE',
          evSkin.odd === 'rgb(255, 255, 255)' &&
          evSkin.even !== 'rgb(255, 255, 255)' &&
          evSkin.blueness >= 24,
          JSON.stringify({ odd: evSkin.odd, even: evSkin.even,
                           blueness: evSkin.blueness }));
    check('  and lifts, rings and glows under the pointer like the rest',
          /, 0\)$/.test(evSkin.ring) &&
          /, 0\.\d+\)$/.test(evHover.ring) &&
          /matrix\(1, 0, 0, 1, 0, -\d/.test(evHover.lift) &&
          evSkin.glow === 'none' && evHover.glow !== 'none' &&
          parseFloat(evHover.radius) >= 6,
          JSON.stringify({ rest: evSkin.ring, hover: evHover.ring,
                           lift: evHover.lift, r: evHover.radius }));
    check('  and a nil zero is quiet by its ink, never by opacity',
          evSkin.nilColor !== null && evSkin.nilOpacity === '1',
          JSON.stringify({ opacity: evSkin.nilOpacity,
                           color: evSkin.nilColor }));

    /*
      THE FILTERS AND THE SORTING ACTUALLY DO SOMETHING.

      Wiring them is a separate line from drawing them, and deleting
      that line left every check above passing: the controls were all
      on screen, correctly labelled, and inert. Only using one finds
      that.

      Searched for one person's own ID, which cannot match anybody
      else, so the expected result is exactly one row and it is a
      different number from the one before.
    */
    const evBefore = figures.length;
    const pickId = await page.evaluate(function () {
      const el = document.querySelector('#lvEveryone tbody tr .lv-ev-id');
      return el ? el.textContent.trim().split(' ')[0] : '';
    });
    await page.fill('#lvEvName', pickId);
    await page.waitForTimeout(350);
    const narrowed = await page.evaluate(function () {
      return { n: document.querySelectorAll('#lvEveryone tbody tr').length,
               id: (document.querySelector('#lvEveryone tbody tr .lv-ev-id') ||
                    { textContent: '' }).textContent.trim().split(' ')[0],
               count: (document.getElementById('lvEvCount') || {}).textContent };
    });
    check('SEARCHING NARROWS IT TO THE ONE PERSON SEARCHED FOR',
          evBefore > 1 && narrowed.n === 1 && narrowed.id === pickId,
          'searched ' + pickId + ', got ' + narrowed.n + ' row(s) (' +
          narrowed.id + ') out of ' + evBefore);
    check('  and the count says so too',
          /1 of \d+ people/.test(narrowed.count), narrowed.count);

    await page.click('#lvEvReset');
    await page.waitForTimeout(350);
    check('  and Reset puts them all back',
          (await page.evaluate(function () {
            return document.querySelectorAll('#lvEveryone tbody tr').length;
          })) === evBefore,
          'back to ' + (await page.evaluate(function () {
            return document.querySelectorAll('#lvEveryone tbody tr').length;
          })) + ' of ' + evBefore);

    /*
      AND A COLUMN HEADING SORTS BY IT.

      Checked on Days used, and the check requires the column to hold
      at least two different values first - a sort over a column of
      identical zeroes is in order whatever the sorting does, and a
      check that cannot fail is worse than no check. If the data is
      flat this fails and says why rather than passing quietly.
    */
    const sortedBy = async function (key, idx) {
      await page.click('#lvEveryone thead th[data-sort="' + key + '"]');
      await page.waitForTimeout(350);
      return page.evaluate(function (i) {
        return Array.prototype.slice.call(
            document.querySelectorAll('#lvEveryone tbody tr'))
          .map(function (r) {
            return Number(r.children[i].textContent.replace(/[^\d.-]/g, ''));
          });
      }, idx);
    };
    /*
      THE VARIETY IS PLANTED, NOT HOPED FOR.

      This read whatever the screen happened to be showing, and the day
      the screen started opening on the current year instead of the one
      this suite writes into, every row held the same figure and the
      check refused to pass - correctly, because a sort over identical
      values is in order whatever the sorting does.

      It would have been easy to delete the guard and let it go green.
      The guard was right; the fixture was the thing missing. So two
      people get two different totals in the year actually on screen,
      and they are taken out again below.
    */
    const sortWho = (s0.panelPeople || []).length
      ? s0.panelPeople : await page.evaluate(function () {
          return Array.prototype.slice.call(
            document.querySelectorAll('#lvFilter option'))
            .map(function (o) { return o.value; });
        });
    const planted = [];
    if (sortWho.length >= 2) {
      for (const [who, qty] of [[sortWho[0], 6], [sortWho[1], 2]]) {
        const made = await api(token, 'POST', '/api/leave/add', {
          employeeId: who, dateFrom: s0.year + '-04-10', leaveType: 'CL',
          qty: qty, status: 'Approved', remarks: MARK + ' sort' });
        if (made.body && made.body.ok) planted.push(who);
      }
      await page.reload();
      await page.waitForTimeout(1800);
    }

    const down = await sortedBy('spent', 10);
    const spread = down.filter(function (v, i) { return down.indexOf(v) === i; });
    check('CLICKING A COLUMN SORTS BY IT, biggest first',
          spread.length > 1 &&
          down.every(function (v, i) { return i === 0 || down[i - 1] >= v; }),
          spread.length < 2
            ? '(every row has the same Days used, so this proves nothing)'
            : JSON.stringify(down));
    const up = await sortedBy('spent', 10);
    check('  and clicking it again turns it round',
          up.every(function (v, i) { return i === 0 || up[i - 1] <= v; }),
          JSON.stringify(up));
    check('  and the heading says which way it is pointing',
          (await page.evaluate(function () {
            const th = document.querySelector('#lvEveryone thead th.is-sorted');
            return th ? th.dataset.sort + (th.classList.contains('is-up') ? ' up' : ' down') : '';
          })) === 'spent up');
    await page.click('#lvEvReset');
    await page.waitForTimeout(300);

    /* the two planted above, taken out again */
    if (planted.length) {
      const mine = (await api(token, 'GET', '/api/leave/rows?year=' + s0.year))
        .body.rows.filter(function (r) {
          return String(r.remarks || '').indexOf(MARK + ' sort') !== -1; });
      for (const r of mine) {
        await api(token, 'POST', '/api/leave/delete', { id: r.id });
      }
      const left = (await api(token, 'GET', '/api/leave/rows?year=' + s0.year))
        .body.rows.filter(function (r) {
          return String(r.remarks || '').indexOf(MARK + ' sort') !== -1; });
      check('  and the rows planted to sort on are gone again',
            left.length === 0, left.length + ' left behind');
      await page.reload();
      await page.waitForTimeout(1800);
    }

    /*
      AND SOMEBODY WHO HAS LEFT IS OUT OF IT UNTIL ASKED FOR.

      The summary above counts active people. If this table counted
      everybody the two would disagree on the first look, which is the
      kind of difference somebody spends an afternoon on - so the
      default is active only, and leavers are one choice away rather
      than hidden.

      Both halves are driven: nobody marked as gone while the filter
      says active, and the ones that appear when it is widened are
      exactly the ones marked as gone. If the roster happens to hold
      no leavers at all this FAILS rather than passing, because then
      it has proved nothing either way.
    */
    const activeOnly = await page.evaluate(function () {
      return { n: document.querySelectorAll('#lvEveryone tbody tr').length,
               gone: document.querySelectorAll('#lvEveryone tbody tr.lv-gone').length };
    });
    await page.selectOption('#lvEvWho', 'all');
    await page.waitForTimeout(350);
    const everyone = await page.evaluate(function () {
      return { n: document.querySelectorAll('#lvEveryone tbody tr').length,
               gone: document.querySelectorAll('#lvEveryone tbody tr.lv-gone').length };
    });
    check('SOMEBODY WHO HAS LEFT IS NOT COUNTED UNTIL ASKED FOR',
          everyone.gone > 0 &&
          activeOnly.gone === 0 &&
          everyone.n === activeOnly.n + everyone.gone,
          everyone.gone === 0
            ? '(nobody on this roster has left, so this proves nothing)'
            : 'active ' + JSON.stringify(activeOnly) + ', all ' +
              JSON.stringify(everyone));
    await page.click('#lvEvReset');
    await page.waitForTimeout(300);

    const WANT_REPORTS = ['lvEveryone', 'lvLedger'];
    const reportable = await page.evaluate(function () {
      return {
        heads: Array.prototype.slice.call(
            document.querySelectorAll('.card-head[data-report]'))
          .map(function (h) { return h.getAttribute('data-report'); }),
        wired: Array.prototype.slice.call(
            document.querySelectorAll('.card-head[data-report]'))
          .filter(function (h) { return !!h.querySelector('.report-btn'); })
          .map(function (h) { return h.getAttribute('data-report'); }),
        buttons: document.querySelectorAll('.report-btn').length,
        onPeople: !!document.querySelector(
          '.card-head[data-report="lvPeople"] .report-btn')
      };
    });
    check('EVERY TABLE THAT OFFERS A DOWNLOAD IS ONE WE MEANT TO OFFER',
          reportable.heads.slice().sort().join(',') ===
          WANT_REPORTS.slice().sort().join(','),
          JSON.stringify(reportable.heads));
    check('  and each of them actually has the button',
          WANT_REPORTS.every(function (k) {
            return reportable.wired.indexOf(k) !== -1;
          }) && reportable.buttons === WANT_REPORTS.length,
          JSON.stringify(reportable.wired) + ', ' +
          reportable.buttons + ' button(s)');
    check('  and nothing is still wired to the table that was removed',
          !reportable.onPeople &&
          reportable.heads.indexOf('lvPeople') === -1,
          JSON.stringify(reportable.heads));

    // =====================================================================
    console.log('');
    console.log('  The panel on first load');
    // =====================================================================
    /*
      IT SHOWED A PROJECTION NOBODY HAD ASKED FOR. The form opens
      pre-filled with one day, so the panel was drawing the balance that
      form WOULD produce - and for a 2027 joiner with no earned allowance
      that read "Earned Leave -1 of 0" on a completely empty record.
    */
    check('IT OPENS ON THE REAL FIGURES, not on what the form would do',
          await page.evaluate(function () {
            return window.__leaveScreen.state.touched === false;
          }));
    check('  three meters, one per allowance',
          s0.meters.length === 3,
          s0.meters.map(function (m) { return m.name; }).join(','));
    check('  and none of them says "after this row" before anything is typed',
          s0.panelFollow.indexOf('After this row') === -1 &&
          !/After this row/.test(await page.evaluate(function () {
            return document.getElementById('lvPanel').textContent;
          })));
    check('  the panel is following the form and says so',
          /Following the row/.test(s0.panelFollow), s0.panelFollow);

    // =====================================================================
    console.log('');
    console.log('  The form says what it is counting');
    // =====================================================================
    /*
      THE UNIT IS NOT DECORATION. Three late arrivals are not three days,
      and a box labelled Days that is counting occurrences is how they
      become three days.
    */
    const unitFor = async function (key) {
      await page.selectOption('#lvType', key);
      await page.waitForTimeout(350);
      return (await look(page)).qtyLabel;
    };
    check('earned leave is counted in days', await unitFor('EL') === 'Days');
    check('HALF-DAY LEAVE IS COUNTED IN HALF-DAYS',
          await unitFor('HD') === 'Half-days');
    check('LATE ARRIVAL IS COUNTED IN TIMES, not days',
          await unitFor('LA') === 'Times');
    check('early leave in times as well', await unitFor('EE') === 'Times');
    check('LWP in days', await unitFor('LWP') === 'Days');

    await page.selectOption('#lvType', 'HD');
    await page.fill('#lvQty', '3');
    await page.waitForTimeout(500);
    const halfNote = (await look(page)).note;
    check('A HALF-DAY ENTRY EXPLAINS THE SPILL BEFORE IT HAPPENS',
          /casual leave first/.test(halfNote) && /1.5 day/.test(halfNote),
          halfNote.slice(0, 120));

    await page.selectOption('#lvType', 'LA');
    await page.waitForTimeout(400);
    check('  and a type with no allowance says it has none',
          /no allowance/i.test((await look(page)).note),
          (await look(page)).note.slice(0, 100));

    await page.selectOption('#lvType', 'CL');
    await page.selectOption('#lvStat', 'Pending');
    await page.waitForTimeout(400);
    check('A PENDING ROW SAYS IT WILL NOT COUNT',
          /not counted|changes no balance/i.test((await look(page)).note),
          (await look(page)).note.slice(0, 110));
    await page.selectOption('#lvStat', 'Approved');

    // =====================================================================
    console.log('');
    console.log('  The panel follows the form, and can be pointed elsewhere');
    // =====================================================================
    /*
      PEOPLE THE PICKER ACTUALLY HOLDS, which is not the whole directory.

      The form's picker leaves out anybody who joined AFTER the year on
      screen - a 2027 joiner has no 2026 leave and should not be
      offered for it. That was invisible while the screen always opened
      on 2027; the day it started opening on the year we are in, this
      asked for people the picker did not have and Playwright spent
      thirty seconds retrying a selectOption before the run died.

      So the list is read off the picker itself rather than off the
      directory. If the two disagree it is the picker that decides what
      can be clicked.
    */
    const onPicker = await page.evaluate(function () {
      return Array.prototype.slice.call(
        document.querySelectorAll('#lvEmp option'))
        .map(function (o) { return o.value; })
        .filter(function (v) { return v && v !== '*'; });
    });
    const people = (await api(token, 'GET', '/api/leave/people')).body.people
      .filter(function (p) { return p.active; })
      .filter(function (p) { return onPicker.indexOf(p.employee_id) !== -1; });
    if (people.length < 2) {
      console.log('  .. fewer than two people the form can be pointed at');
    } else {
      const a = people[0], b = people[1];

      /*
        MOVE IT TO a FIRST, THEN TO b, AND ASSERT ON THE SECOND MOVE.

        The first version selected only people[0], which is whoever the
        form already opens on - so "the panel followed" was true before
        anything happened, and breaking the handler outright still passed.
        An assertion that cannot fail is worse than none, because it is
        also a claim that somebody checked.
      */
      await page.selectOption('#lvEmp', a.employee_id);
      await page.waitForTimeout(500);
      await page.selectOption('#lvEmp', b.employee_id);
      await page.waitForTimeout(700);
      check('CHANGING THE EMPLOYEE ON THE FORM DRAGS THE PANEL WITH IT',
            await page.evaluate(function () {
              return document.getElementById('lvFilter').value;
            }) === b.employee_id,
            'form moved to ' + b.employee_id + ', panel showing ' +
            await page.evaluate(function () {
              return document.getElementById('lvFilter').value;
            }));

      await page.selectOption('#lvEmp', a.employee_id);
      await page.waitForTimeout(600);

      await page.selectOption('#lvFilter', b.employee_id);
      await page.waitForTimeout(700);
      const looking = await look(page);
      check('POINTING THE FILTER ELSEWHERE IS A LOOK, AND SAYS SO',
            /LOOKING ONLY/.test(looking.panelFollow), looking.panelFollow);
      check('  and names who the row would actually go to',
            looking.panelFollow.indexOf(a.name.split(' ')[0]) !== -1,
            looking.panelFollow);
      check('  with a way back to the form',
            looking.panelHasFollowButton);

      await page.click('[data-follow]');
      await page.waitForTimeout(600);
      check('  which returns it',
            /Following the row/.test((await look(page)).panelFollow));
    }

    // =====================================================================
    console.log('');
    console.log('  All employees: the preview, and the panel staying put');
    // =====================================================================
    await page.selectOption('#lvEmp', '*');
    await page.selectOption('#lvType', 'CL');
    await page.fill('#lvQty', '2');
    await page.fill('#lvRem', MARK + ' bulk');
    await page.waitForTimeout(1400);
    const bulk = await look(page);

    /*
      HIS CORRECTION, AND THE REASON IT IS HERE. The first build replaced
      the Individual status panel with the bulk preview. The panel stays;
      the preview goes under the form.
    */
    check('THE INDIVIDUAL STATUS PANEL IS STILL THERE WITH ALL EMPLOYEES SELECTED',
          bulk.meters.length === 3 && bulk.panelTitle === 'Individual status',
          bulk.panelTitle + ', ' + bulk.meters.length + ' meters');
    check('  and the preview is under the form, not in its place',
          bulk.previewTiles.length === 3, JSON.stringify(bulk.previewTiles));
    check('THE EMPLOYEE BOX LOOKS DIFFERENT WHEN IT MEANS EVERYBODY',
          bulk.empIsBulk);
    check('AND THE BUTTON SAYS HOW MANY ROWS IT IS ABOUT TO WRITE',
          /^Add \d+ rows$/.test(bulk.addLabel), bulk.addLabel);
    check('  naming who it reaches',
          bulk.previewChips.length > 0,
          String(bulk.previewChips.length) + ' named');

    const reach = Number((bulk.addLabel.match(/\d+/) || [0])[0]);
    check('  and the count on the button matches the names listed',
          reach === bulk.previewChips.length,
          bulk.addLabel + ' vs ' + bulk.previewChips.length + ' chips');

    /*
      WHO IS SKIPPED, WITH THE REASON, BEFORE THE BUTTON IS PRESSED.
      Only checked when this directory actually has somebody to skip.
    */
    const skippable = (await api(token, 'GET', '/api/leave/people')).body.people
      .filter(function (p) { return !p.active; });
    if (skippable.length) {
      check('SOMEBODY WHO HAS LEFT IS SKIPPED, AND THE REASON IS GIVEN',
            bulk.previewWarnings.some(function (w) {
              return /skipped/i.test(w) && /inactive/i.test(w);
            }), JSON.stringify(bulk.previewWarnings).slice(0, 160));
    } else {
      console.log('  .. nobody on this directory is inactive, so the skip');
      console.log('     warning cannot be driven here');
    }

    // =====================================================================
    console.log('');
    console.log('  Recording for everybody, and undoing it in one click');
    // =====================================================================
    await page.click('#lvAdd');
    await page.waitForTimeout(2500);
    const wrote = await look(page);

    check('THE BATCH IS ONE LINE IN THE LEDGER, not ' + reach + ' of them',
          wrote.batchRows >= 1, String(wrote.batchRows) + ' batch lines');
    check('  saying how many employees it covers',
          /\d+ employees/.test(
            await page.evaluate(function () {
              const r = document.querySelector('tr.lv-batch');
              return r ? r.textContent : '';
            })));

    const rowsNow = (await api(token, 'GET', '/api/leave/rows?year=' + year)).body.rows;
    const mineNow = rowsNow.filter(function (r) {
      return String(r.remarks || '').indexOf(MARK) !== -1;
    });
    check('  and ' + reach + ' rows really were written',
          mineNow.length === reach,
          mineNow.length + ' rows carrying the marker');
    check('  all under one batch number',
          mineNow.length > 0 &&
          mineNow.every(function (r) { return r.batch === mineNow[0].batch; }),
          JSON.stringify(mineNow.map(function (r) { return r.batch; }).slice(0, 5)));

    /* THE GRAPH MOVED. The whole point of recording is that the summary
       changes, and a screen that writes without redrawing is one somebody
       reloads to check. */
    const afterWrite = await api(token, 'GET', '/api/leave/summary?year=' + year);
    const casualBefore = baseline.allowances
      .filter(function (a) { return a.key === 'CL'; })[0].spent;
    const casualAfter = afterWrite.body.allowances
      .filter(function (a) { return a.key === 'CL'; })[0].spent;
    check('THE CASUAL LEAVE SPENT WENT UP BY 2 DAYS PER PERSON REACHED',
          near(casualAfter - casualBefore, 2 * reach),
          'went from ' + casualBefore + ' to ' + casualAfter +
          ', expected +' + (2 * reach));

    const shown = await page.evaluate(function () {
      const el = document.querySelector('.lv-cap:nth-child(2) .lv-cap-v');
      return el ? el.textContent.replace(/\s+/g, ' ').trim() : '';
    });
    check('  and the bar on screen agrees with the server',
          shown.indexOf(String(
            Math.round((afterWrite.body.allowances
              .filter(function (a) { return a.key === 'CL'; })[0].left) * 10) / 10)) !== -1,
          'screen says "' + shown + '"');

    /*
      EXPANDING AND DELETING OUR OWN BATCH, BY NUMBER.

      The first version of this clicked `[data-open]` and `[data-delbatch]`
      - whichever batch happened to be first on screen - and on a database
      with a real festival already in it, that is somebody else's. It
      opened the wrong one, then DELETED the wrong one, and the "nothing
      was left behind" check at the end is what caught it.

      A test that writes to the live database may only ever touch rows it
      wrote itself, and the only way to be sure of that is to address them
      by the id the server gave back.
    */
    const myBatch = mineNow.length ? mineNow[0].batch : null;
    const kidsBefore = (await look(page)).kidRows;

    await page.evaluate(function (b) {
      const el = document.querySelector('[data-open="' + b + '"]');
      if (el) el.click();
    }, myBatch);
    await page.waitForTimeout(700);
    const kidsAfter = (await look(page)).kidRows;
    check('THE BATCH OPENS TO SHOW EVERYBODY IN IT',
          kidsAfter - kidsBefore === reach,
          'showed ' + (kidsAfter - kidsBefore) + ' more rows, expected ' + reach);

    page.once('dialog', function (d) { d.accept(); });
    await page.evaluate(function (b) {
      const el = document.querySelector('[data-delbatch="' + b + '"]');
      if (el) el.click();
    }, myBatch);
    await page.waitForTimeout(2500);

    const left = (await api(token, 'GET', '/api/leave/rows?year=' + year)).body.rows
      .filter(function (r) { return String(r.remarks || '').indexOf(MARK) !== -1; });
    check('DELETE BATCH REMOVES ALL ' + reach + ' IN ONE ACTION',
          left.length === 0, left.length + ' left behind');

    // =====================================================================
    console.log('');
    console.log('  The half-day spill, on screen');
    // =====================================================================
    /*
      The rule nobody would guess from looking: a half-day leave spends
      casual leave, and earned leave once casual is gone. Driven on one
      person, with enough casual first to use their allowance up.
    */
    if (people.length) {
      const p = people[0];
      const mine = function () {
        return api(token, 'GET', '/api/leave/person/' + p.employee_id +
                   '?year=' + year);
      };
      const start = (await mine()).body.position;
      const casualLeft = start.lines
        .filter(function (l) { return l.key === 'CL'; })[0].left;

      /* fill casual exactly, then one more half-day, which must spill */
      if (casualLeft > 0) {
        await api(token, 'POST', '/api/leave/add', {
          employeeId: p.employee_id, dateFrom: year + '-02-09',
          leaveType: 'CL', qty: casualLeft, status: 'Approved',
          remarks: MARK + ' fill'
        });
      }
      await api(token, 'POST', '/api/leave/add', {
        employeeId: p.employee_id, dateFrom: year + '-02-10',
        leaveType: 'HD', qty: 2, status: 'Approved', remarks: MARK + ' spill'
      });

      /*
        THE FILTER, NOT THE FORM. Choosing an employee on the FORM is
        touching the form, which is exactly what makes the panel start
        projecting - so the meter would show the balance after the
        pre-filled row and the table would show the real one, and the two
        would disagree by a day for a good reason.

        The filter only points the panel. That is the state this
        assertion is about.
      */
      await page.reload();
      await page.waitForTimeout(2200);
      await page.selectOption('#lvFilter', p.employee_id);
      await page.waitForTimeout(900);
      const spilled = await look(page);
      check('  and the panel is reporting, not projecting',
            await page.evaluate(function () {
              return window.__leaveScreen.state.touched === false;
            }));

      const earned = spilled.meters
        .filter(function (m) { return /Earned/.test(m.name); })[0];
      const casual = spilled.meters
        .filter(function (m) { return /Casual/.test(m.name); })[0];

      check('CASUAL IS USED UP, and the meter shows nothing left',
            casual && near(casual.left, 0), casual ? casual.left : '(no meter)');
      check('AND THE HALF-DAY CAME OUT OF EARNED LEAVE INSTEAD',
            earned && /half-day/i.test(earned.brk), earned ? earned.brk : '');
      check('  with the panel saying how much of it did',
            earned && /From half-days/i.test(earned.brk), earned ? earned.brk : '');

      /*
        AND THE BAND AT THE TOP AGREES WITH THE METERS BELOW IT. This used
        to compare the meter against the employee-wise table, which was a
        second rendering of the same arithmetic. The table is gone; the
        band is the second rendering now, and it is the one the eye lands
        on first, so it is the one that must not be a day out.
      */
      const bandLeft = spilled.figs
        .filter(function (f) { return / left$/.test(f.label); })[0];
      const metersLeft = spilled.meters.filter(function (m) {
        return m.of; }).reduce(function (a, m) {
        return a + Number(String(m.left).replace(/[^\d.-]/g, ''));
      }, 0);
      check('  and the band at the top agrees with the meters',
            bandLeft && spilled.meters.length === 3 &&
            near(bandLeft.n, metersLeft),
            bandLeft ? ('band ' + bandLeft.n + ' vs meters ' + metersLeft +
                        ' over ' + spilled.meters.length + ' meters')
                     : '(no band)');
      check('  and it is showing the person the filter was pointed at',
            spilled.idSub.indexOf(p.employee_id) !== -1,
            spilled.idName + ' / ' + spilled.idSub);
    }

    // =====================================================================
    console.log('');
    console.log('  The projection appears only once the form is touched');
    // =====================================================================
    await page.reload();
    await page.waitForTimeout(2200);
    const quiet = await look(page);
    check('nothing is projected on a fresh load',
          !quiet.peek, quiet.peek);

    /*
      =====================================================================
      AND THE FIGURES DO NOT MOVE UNTIL THE BUTTON IS PRESSED
      =====================================================================

      THE WORST BUG THIS SCREEN HAS HAD, and nothing here would have
      caught it.

      The panel swapped its whole contents for the projection the moment
      the form was touched. With nothing recorded, an empty ledger below
      it and no button pressed, the card read:

          39 DAYS LEFT   1 USED   40 ALLOWANCE
          EARNED LEAVE 15 / 16   Allowance 16   Taken 1

      Every figure was a guess about a row that did not exist. Picking
      somebody from the dropdown is enough to touch the form, so merely
      LOOKING UP a colleague showed their leave with a phantom day
      already spent.

      The old assertions passed throughout. They asked whether the words
      "After this row" were on the page - which they were - and never
      once asked what the numbers said. A test that checks a caption
      while the figures beside it lie is worse than no test, because it
      reports the screen as working.

      So this one reads the figures, before and after, and requires them
      to be IDENTICAL. The projection is checked separately, as a band
      that must appear and must say it has not been saved.
    */
    await page.fill('#lvQty', '3');
    await page.waitForTimeout(1400);
    const moved = await look(page);

    check('THE FIGURES DO NOT MOVE UNTIL THE BUTTON IS PRESSED',
          JSON.stringify(moved.figs) === JSON.stringify(quiet.figs) &&
          moved.figs.length === 3,
          'was ' + JSON.stringify(quiet.figs) +
          ', now ' + JSON.stringify(moved.figs));

    check('  nor do the meters',
          JSON.stringify(moved.meters) === JSON.stringify(quiet.meters) &&
          moved.meters.length === 3,
          'was ' + JSON.stringify(quiet.meters) +
          ', now ' + JSON.stringify(moved.meters));

    /*
      THE ARITHMETIC, NOT A STRING. The first version of this looked for
      "16" in the band, which is only there for somebody who has taken
      nothing - so it failed the moment the test person had a day
      against them, for no fault at all. Three days typed must move some
      line down by three, whatever it started at.
    */
    const byThree = moved.moves.filter(function (m) {
      return Math.abs((/ taken$/.test(m.name) ? m.to - m.from
                                              : m.from - m.to) - 3) < 0.001;
    });
    check('TYPING A QUANTITY SHOWS WHAT THE ROW WOULD DO',
          /would change/i.test(moved.peek) && byThree.length === 1,
          JSON.stringify(moved.moves) + ' from ' + JSON.stringify(moved.peek));

    check('  SAYING IN AS MANY WORDS THAT IT HAS NOT HAPPENED',
          /NOT SAVED YET/.test(moved.peek), moved.peek);

    // =====================================================================
    console.log('');
    console.log('  HR sends two shapes of file, and both have to open');
    // =====================================================================
    /*
      THE EXTENSION HAS ALREADY LIED ONCE.

      EAS_Att_Summary_Jan-Nov-26.xls is tab separated TEXT. The next one
      HR sent, with the same name and .xlsx, is a real workbook - a ZIP
      of XML, which .text() reads as mojibake and the parser refuses
      with "that does not look like the attendance export".

      So the page decides on the CONTENT, not the name: a real workbook
      begins with the two bytes PK, the signature of every ZIP ever
      written. These drive both branches through the actual card.

      SheetJS itself is stubbed. It is a pinned library that uploads.html
      has used for a year, and the thing worth testing is this page's
      own wiring - that a ZIP is recognised, handed over, and that what
      comes back is what gets posted. A stub also means the check runs
      on a machine where node vendor.js has not been run.
    */
    /*
      THE GRID OF RAW VALUES, which is what the fixed conversion asks
      for: serial numbers, not formatted text. 46388 is 2027-01-01.
    */
    const sheetGrid = [
      ['EmployeeID', 'Name', 'Start Date', 'End Date',
       'E/L', 'C/L', 'S/L', 'LWOP', 'Late', 'Early'],
      ['20000011', 'Not On The Directory', 46388, 46721, 0, 0, 0, 0, 0, 0]
    ];

    await page.evaluate(function (grid) {
      window.__sheetCalls = [];
      window.XLSX = {
        read: function (bytes, opts) {
          window.__sheetCalls.push({ bytes: bytes.length, opts: opts });
          return { SheetNames: ['Sheet1'], Sheets: { Sheet1: {} } };
        },
        utils: {
          sheet_to_json: function (sheet, opts) {
            window.__sheetCalls.push({ json: opts });
            return grid;
          },
          /*
            STILL HERE, AND IT MUST NOT BE CALLED.

            sheet_to_csv is what the page used to use, and it has no raw
            option whatever is passed to it - so it wrote each cell's
            FORMATTED text, a date came out as "1/1/26", and the whole
            upload was refused for having no readable Start Date. If
            anything reaches for it again, the count below says so.
          */
          sheet_to_csv: function () {
            window.__sheetCalls.push({ csv: 'THE OLD WAY' });
            return '';
          }
        }
      };
    }, sheetGrid);

    /* a file whose first two bytes are PK, as a workbook's are */
    await page.setInputFiles('#lvXFile', {
      name: 'EAS_Att_Summary.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]),
                             Buffer.alloc(200)])
    });
    await page.waitForTimeout(2000);

    const sheet = await page.evaluate(function () {
      return {
        calls: window.__sheetCalls || [],
        up: !document.getElementById('lvXCard').hidden,
        named: document.getElementById('lvXName').textContent,
        out: (document.getElementById('lvXOut') || {}).textContent || ''
      };
    });
    check('CHOOSING A FILE OPENS ITS CARD, with the name on it',
          sheet.up && /^EAS_Att_Summary\.xlsx/.test(sheet.named),
          JSON.stringify([sheet.up, sheet.named]));
    await page.click('#lvXShut');
    check('  and the cross puts it away',
          await page.evaluate(function () {
            return document.getElementById('lvXCard').hidden &&
                   document.getElementById('lvXOut').textContent === ''; }));

    check('A REAL .xlsx IS RECOGNISED BY ITS CONTENT AND HANDED TO THE READER',
          sheet.calls.length === 2 && sheet.calls[0].opts &&
          sheet.calls[0].opts.type === 'array',
          JSON.stringify(sheet.calls));

    /*
      raw: true MATTERS. A date in a workbook is a serial number, and
      without this SheetJS formats it using the cell's own display
      format - whatever HR's machine was set to. The number is handed
      over untouched and attendance.js turns it into a date, so the
      period does not depend on somebody else's regional settings.
    */
    /*
      AS RAW VALUES, AND THROUGH THE FUNCTION THAT HONOURS raw.

      This used to assert raw:true on sheet_to_csv, which takes no such
      option - so the assertion passed while the page was handing back
      formatted text and every real upload was refused. It now checks
      that the call goes to sheet_to_json with header:1 and raw:true,
      and that nothing touched sheet_to_csv at all.
    */
    check('  AS RAW VALUES, NOT AS SOMEBODY ELSE\u2019S DATE FORMAT',
          sheet.calls[1] && sheet.calls[1].json &&
          sheet.calls[1].json.raw === true &&
          sheet.calls[1].json.header === 1 &&
          !sheet.calls.some(function (c) { return c.csv; }),
          JSON.stringify(sheet.calls[1]));

    /*
      THE REPORT, NOT JUST THE DATES.

      This first asked only whether 2026-01-01 and 2026-11-30 appeared
      anywhere in the card. The period guard added later refuses a file
      that ends before the record begins - and its refusal QUOTES both
      of those dates back. So the check carried on passing over a file
      that had been rejected and never compared at all.

      The serials below are 2027, which the system does keep, and the
      assertion now wants the line only a successful read draws: the
      period followed by how many people were in the file.
    */
    check('  AND THE SERIAL DATES COME OUT AS THE RIGHT PERIOD',
          /2027-01-01/.test(sheet.out) && /2027-11-30/.test(sheet.out) &&
          /people in the file/.test(sheet.out) &&
          !/Could not read it/.test(sheet.out),
          sheet.out.replace(/\s+/g, ' ').slice(0, 150));

    /* and the text shape still goes straight through, untouched */
    await page.evaluate(function () { window.__sheetCalls = []; });
    await page.setInputFiles('#lvXFile', {
      name: 'EAS_Att_Summary.xls',
      mimeType: 'text/plain',
      buffer: Buffer.from(
        'EmployeeID\tName\tStart Date\tEnd Date\tLate\n' +
        '20000012\tAlso Not Here\t1/1/2027\t11/30/2027\t4\n')
    });
    await page.waitForTimeout(1800);

    const plain = await page.evaluate(function () {
      return { calls: (window.__sheetCalls || []).length,
               out: (document.getElementById('lvXOut') || {}).textContent || '' };
    });
    check('AND TAB SEPARATED TEXT NEVER GOES NEAR THE READER',
          plain.calls === 0 && /2027-01-01/.test(plain.out) &&
          /people in the file/.test(plain.out),
          plain.calls + ' calls: ' + plain.out.replace(/\s+/g, ' ').slice(0, 110));

    // =====================================================================
    console.log('');
    console.log('  Changing the year');
    // =====================================================================
    /*
      THE SCREEN SAYS IT IS BUSY WHILE IT IS OUT OF DATE.

      Every figure here belongs to one year, so changing it repaints all
      of them from a fetch. Without the dim, the screen sat showing LAST
      year's numbers under the new year's heading until the reply landed
      and then snapped - telling the truth about a year nobody had asked
      about for as long as it took.

      THE REPLY IS HELD BACK ON PURPOSE. The first version of this check
      simply changed the year and looked: on a local server the fetch
      had already finished, so it saw a settled screen and reported no
      dim at all. It could not have told a working fade from a deleted
      one. Holding boot for a moment is the only way the window exists
      to be looked at.
    */
    const years = await page.evaluate(function () {
      return Array.prototype.slice.call(
        document.querySelectorAll('#lvYear option'))
        .map(function (o) { return o.value; });
    });
    const other = years.filter(function (y) {
      return Number(y) !== Number(s0.year); })[0];

    if (!other) {
      console.log('    - skipped: only one year in the picker');
    } else {
      await page.route('**/api/leave/boot*', async function (route) {
        await new Promise(function (r) { setTimeout(r, 900); });
        return route.continue();
      });
      const seeState = function () {
        return page.evaluate(function () {
          const card = document.querySelector('#view-leave .card');
          return {
            busy: document.getElementById('page')
                    .classList.contains('is-swapping'),
            opacity: Number(getComputedStyle(card).opacity),
            clickable: getComputedStyle(card).pointerEvents !== 'none',
            fresh: document.querySelectorAll('#view-leave .card.is-fresh').length
          };
        });
      };

      const settled = await seeState();
      page.selectOption('#lvYear', other).catch(function () { /* awaited below */ });
      await page.waitForTimeout(350);
      const during = await seeState();

      check('CHANGING THE YEAR DIMS THE FIGURES WHILE THEY ARE OUT OF DATE',
            settled.opacity === 1 && during.busy &&
            during.opacity < 0.7,
            'settled ' + settled.opacity + ', mid-swap ' +
            JSON.stringify(during));
      check('  and nothing half-drawn can be clicked',
            during.clickable === false, String(during.clickable));

      /*
        WAITED FOR, NOT TIMED. The settle class is on for half a second
        and the first version of this looked a second and a half after
        the swap began - by which point it had come and gone, and the
        check reported "0 cards settling" against a feature that was
        working. Timing a thing that is deliberately brief is how a
        test ends up asserting its own stopwatch.
      */
      let settledIn = true;
      /*
        WAITED ON THE OPACITY, NOT ON THE CLASS.

        Taking the class off starts a fade; it does not finish one. The
        first version waited for the class and read the opacity the
        instant it went, caught the transition a third of the way back,
        and failed at 0.38 - on a screen that was in the middle of
        doing exactly the right thing.

        What a person sees is the figures being readable again, so that
        is what is waited for.
      */
      await page.waitForFunction(function () {
        const card = document.querySelector('#view-leave .card');
        return !document.getElementById('page')
                  .classList.contains('is-swapping') &&
               Number(getComputedStyle(card).opacity) === 1;
      }, null, { timeout: 20000 });
      const back = await seeState();
      check('  AND THEY COME BACK, rather than staying grey',
            !back.busy && back.opacity === 1 && back.clickable,
            JSON.stringify(back));

      try {
        await page.waitForFunction(function () {
          return document.querySelectorAll('#view-leave .card.is-fresh')
                   .length > 0;
        }, null, { timeout: 3000 });
      } catch (e) { settledIn = false; }
      check('  and the rows settle in rather than appearing at once',
            settledIn, 'no card was ever marked to settle');

      check('  and the year that was picked is the year on screen',
            (await page.inputValue('#lvYear')) === other,
            (await page.inputValue('#lvYear')) + ' vs ' + other);

      /*
        AND IT CLEARS ITSELF. A card left carrying the settle class
        never animates again, so the SECOND year change would be the
        flat snap this whole section exists to remove - and every
        check above would still pass.
      */
      let cleared = true;
      try {
        await page.waitForFunction(function () {
          return document.querySelectorAll('#view-leave .card.is-fresh')
                   .length === 0;
        }, null, { timeout: 3000 });
      } catch (e) { cleared = false; }
      check('  and the settling is taken off again, so it can run next time',
            cleared, 'the class was never removed');

      await page.unroute('**/api/leave/boot*');
      await page.selectOption('#lvYear', String(s0.year));
      await page.waitForTimeout(1200);
    }

    // =====================================================================
    console.log('');
    console.log('  The same screen, for somebody who may only look');
    // =====================================================================
    /*
      EVERYTHING ABOVE THIS RUNS AS THE ACCOUNT THAT KEEPS THE RECORD,
      which is why none of it noticed the other half of the screen.

      Two levels: leave_access is "may open the screen", leave_manage
      is uploading HR's file, recording rows by hand, and the ledger.
      Most of the people who need this screen were only meant to look
      at it, and until this section nothing opened it as one of them -
      so the whole view-only path was unexercised, and making the three
      cards merely hidden instead of removed broke nothing here.

      REMOVED, NOT HIDDEN, is the thing being asserted. A hidden card
      still has its contents in the page, and the ledger is every row
      of leave, sickness and lateness for thirty-six people with the
      certificates attached. The server does not send it either - that
      is driven in attendance-test, which is where a permission belongs
      - but a card left in the DOM says the page would have shown it
      given the chance, and the next change to the server is one line
      from giving it the chance.
    */
    const looker = (await db.query(
      "SELECT employee_id, role FROM account " +
      " WHERE employee_id <> $1 AND role <> 'MASTER' ORDER BY employee_id LIMIT 1",
      [who.can.employee_id]))[0];

    if (!looker) {
      console.log('    - skipped: no second account to try this with');
    } else {
      const wasLook = (await db.query(
        'SELECT leave_access, leave_manage FROM account WHERE employee_id = $1',
        [looker.employee_id]))[0];
      await db.query(
        'UPDATE account SET leave_access = true, leave_manage = false ' +
        ' WHERE employee_id = $1', [looker.employee_id]);

      const lookPage = await browser.newPage({ viewport: { width: 1500, height: 1200 } });
      const lookBroke = [];
      lookPage.on('pageerror', function (e) {
        lookBroke.push(String(e).slice(0, 120));
      });
      await openLeave(lookPage,
        auth.signToken(looker.employee_id, looker.role));

      const seen = await lookPage.evaluate(function () {
        const heads = Array.prototype.slice.call(
            document.querySelectorAll('#view-leave .card-head'))
          .map(function (h) {
            const copy = h.cloneNode(true);
            Array.prototype.forEach.call(copy.querySelectorAll('.head-note'),
              function (n) { n.remove(); });
            return copy.textContent.replace(/\s+/g, ' ').trim().toLowerCase();
          });
        return {
          opened: !document.getElementById('page').hidden,
          heads: heads,
          /* anything at all left behind by the three restricted cards */
          leftovers: ['lvAdd', 'lvEmp', 'lvXFile', 'lvLedger', 'lvCount',
                      'lvXOut', 'lvFile', 'lvRem']
            .filter(function (id) { return !!document.getElementById(id); }),
          stillTagged: document.querySelectorAll('[data-needs="manage"]').length,
          /* and the part they ARE allowed is drawn */
          everybodyRows: document.querySelectorAll('#lvEveryone tbody tr').length,
          panel: !!document.querySelector('#lvPanel .lv-meter')
        };
      });

      check('THE SCREEN OPENS FOR SOMEBODY WHO MAY ONLY LOOK',
            seen.opened && lookBroke.length === 0,
            seen.opened ? (lookBroke.join(' | ') || 'no errors')
                        : 'the page never opened: ' + lookBroke.join(' | '));
      check('  and they get the summary, everybody, and one person',
            seen.heads.length === 3 &&
            seen.heads[0].indexOf('leave summary') === 0 &&
            seen.heads[1].indexOf('everybody') === 0 &&
            seen.heads[2].indexOf('individual status') === 0,
            JSON.stringify(seen.heads));
      check('  AND THE THREE RESTRICTED CARDS ARE REMOVED, NOT HIDDEN',
            seen.leftovers.length === 0 && seen.stillTagged === 0,
            JSON.stringify(seen.leftovers) + ', ' + seen.stillTagged +
            ' card(s) still in the page');
      check('  and what they ARE allowed is drawn, not left blank',
            seen.everybodyRows > 0 && seen.panel,
            seen.everybodyRows + ' row(s), panel ' + seen.panel);

      /*
        AND THE PICKER STILL CHANGES WHO THE PANEL SHOWS. It is their
        only way to look somebody up now that the form's picker is
        gone, and it used to take its default from that form.
      */
      const names = await lookPage.evaluate(function () {
        return Array.prototype.slice.call(
          document.querySelectorAll('#lvFilter option'))
          .map(function (o) { return o.value; });
      });
      if (names.length > 1) {
        const first = await lookPage.textContent('.lv-id-nm');
        await lookPage.selectOption('#lvFilter', names[1]);
        await lookPage.waitForTimeout(700);
        const second = await lookPage.textContent('.lv-id-nm');
        check('  and the picker still moves the panel to somebody else',
              first !== second, first + ' -> ' + second);
      }

      await lookPage.close();
      await db.query(
        'UPDATE account SET leave_access = $2, leave_manage = $3 ' +
        ' WHERE employee_id = $1',
        [looker.employee_id, !!wasLook.leave_access, !!wasLook.leave_manage]);
    }

    // =====================================================================
    console.log('');
    console.log('  The chat head gets out of the way');
    // =====================================================================
    /*
      IT SITS ON THE ACTION BUTTONS.

      The Messages pill is fixed to the bottom right, which is the right
      place for it until something underneath matters more - and on this
      screen it covers Undo and Delete on the last row of the ledger.
      Scrolling does not help: it is fixed, so it follows.

      So it is draggable, like the Messenger bubble or Assistive Touch.
      These drive the three things that can go wrong: it has to move, a
      drag must not count as a click, and it must still be where it was
      left after a reload.
    */
    const dockAt = function () {
      return page.evaluate(function () {
        const el = document.getElementById('msgr');
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { right: Math.round(window.innerWidth - r.right),
                 bottom: Math.round(window.innerHeight - r.bottom) };
      });
    };
    const panelOpen = function () {
      return page.evaluate(function () {
        const p = document.getElementById('msgrPanel');
        return !!p && !p.hidden;
      });
    };

    /*
      THE OVERLAP IS REAL, AND THE DRAG IS WHAT FIXES IT.

      A spacer under the table was tried first and could not do it: the
      ledger has its own scroller, so the space went inside it and the
      last row still came to rest under the pill. Padding cannot promise
      this anyway - it only helps somebody who scrolls all the way to
      the bottom, and a person stops scrolling the moment they can see
      the row they want.

      So the drag is the fix, and this measures both halves of it: the
      buttons ARE covered where the pill sits by default, and they are
      NOT covered once it has been moved. Asserting only the second half
      would pass just as well on a screen where nothing ever overlapped,
      which is the shape the first spacer check took and why it passed
      with the spacer deleted.
    */
    const btnVsDock = function () {
      return page.evaluate(function () {
        const rows = document.querySelectorAll('#lvLedger tbody tr');
        const dock = document.getElementById('msgr');
        if (!rows.length || !dock) return null;
        const last = rows[rows.length - 1];
        last.scrollIntoView({ block: 'end' });
        const btn = last.querySelector('button');
        if (!btn) return null;
        const b = btn.getBoundingClientRect(), d = dock.getBoundingClientRect();
        return !(b.right < d.left || b.left > d.right ||
                 b.bottom < d.top || b.top > d.bottom);
      });
    };
    const coveredAtRest = await btnVsDock();
    check('THE PILL DOES COVER THE LAST ROW\u2019S BUTTONS WHERE IT STARTS',
          coveredAtRest === null || coveredAtRest === true,
          coveredAtRest === null ? '(no rows to check)'
                                 : 'nothing overlapped, so the drag below ' +
                                   'proves nothing');

    const dockStart = await dockAt();
    const bar = await page.$('#msgrBar');
    const barBox = bar ? await bar.boundingBox() : null;

    if (!barBox) {
      console.log('    - skipped: no messenger on this page');
    } else {
      /*
        DRAGGED NEARLY THE WHOLE WAY ACROSS, on purpose. The first
        version moved it 460px, which still fitted inside the small
        window the last check shrinks to - so deleting the clamp broke
        nothing and the check passed over a dock that was never in
        danger. It has to end up somewhere that the smaller window
        genuinely cannot hold.
      */
      await page.mouse.move(barBox.x + barBox.width / 2,
                            barBox.y + barBox.height / 2);
      await page.mouse.down();
      await page.mouse.move(120, 140, { steps: 14 });
      await page.mouse.up();
      await page.waitForTimeout(400);

      const dockMoved = await dockAt();
      check('THE CHAT HEAD CAN BE DRAGGED OFF THE ACTION BUTTONS',
            dockMoved.right > dockStart.right + 600 &&
            dockMoved.bottom > dockStart.bottom + 500,
            JSON.stringify(dockStart) + ' -> ' + JSON.stringify(dockMoved));

      /*
        AND THAT IS WHAT IT WAS FOR: the buttons it was sitting on are
        now reachable. Moving the pill a long way and the buttons coming
        free are two different facts, and only the second one is the
        complaint. Paired with the check above this one, which proves
        they were covered to begin with.
      */
      const freedByDrag = await btnVsDock();
      check('  AND THE BUTTONS IT WAS SITTING ON ARE NOW REACHABLE',
            freedByDrag === null || freedByDrag === false,
            freedByDrag === null ? '(no rows to check)'
                                 : 'still covered after the drag');

      /*
        AND DRAGGING IT IS NOT CLICKING IT. Without the click that
        follows a drag being swallowed, every move opens the panel -
        which is worse than not being able to move it at all.
      */
      check('  AND MOVING IT DOES NOT OPEN THE PANEL',
            (await panelOpen()) === false);

      /* the click that is only a click still works */
      await page.click('#msgrBar');
      await page.waitForTimeout(400);
      check('  while a plain click still opens it', await panelOpen() === true);

      /*
        AND THE OPEN PANEL IS ON THE SCREEN.

        The panel grows UPWARD out of the pill, and the pill can now be
        anywhere. Dragged near the top there is no room above it: the
        panel opens off the top of the window and its close button goes
        with it, leaving a reload as the only way out.

        "The panel is open" does not catch that - it is open, it is just
        somewhere nobody can reach. So this asks where it actually is.
      */
      check('  AND THE OPEN PANEL IS SOMEWHERE IT CAN BE REACHED',
            await page.evaluate(function () {
              const p = document.getElementById('msgrPanel');
              const x = document.getElementById('msgrClose');
              if (!p || !x) return false;
              const pr = p.getBoundingClientRect();
              const xr = x.getBoundingClientRect();
              return pr.top >= -1 && pr.bottom <= window.innerHeight + 1 &&
                     xr.top >= -1 && xr.bottom <= window.innerHeight + 1;
            }),
            JSON.stringify(await page.evaluate(function () {
              const r = document.getElementById('msgrPanel').getBoundingClientRect();
              return { top: Math.round(r.top), bottom: Math.round(r.bottom),
                       viewport: window.innerHeight };
            })));

      await page.click('#msgrClose');
      await page.waitForTimeout(300);

      await page.reload();
      await page.waitForTimeout(2200);
      const dockBack = await dockAt();
      check('  AND IT IS STILL THERE AFTER A RELOAD',
            JSON.stringify(dockBack) === JSON.stringify(dockMoved),
            JSON.stringify(dockMoved) + ' -> ' + JSON.stringify(dockBack));

      /*
        A SMALLER WINDOW MUST NOT STRAND IT. Dragged far left on a wide
        screen and opened on a laptop, it would otherwise sit off the
        edge with no way to reach it again.
      */
      await page.setViewportSize({ width: 760, height: 620 });
      await page.waitForTimeout(500);
      const dockSmall = await dockAt();
      check('  AND A SMALLER WINDOW PULLS IT BACK ON SCREEN',
            await page.evaluate(function () {
              const r = document.getElementById('msgr').getBoundingClientRect();
              return r.left >= -1 && r.top >= -1 &&
                     r.right <= window.innerWidth + 1 &&
                     r.bottom <= window.innerHeight + 1;
            }) && dockSmall.right < dockMoved.right,
            JSON.stringify(dockMoved) + ' -> ' + JSON.stringify(dockSmall));
      await page.setViewportSize({ width: 1500, height: 1000 });
      await page.evaluate(function () {
        try { window.localStorage.removeItem('easMsgrPos'); } catch (e) { /* ok */ }
      });
    }

    // =====================================================================
    console.log('');
    console.log('  Nothing was left behind');
    // =====================================================================
  } catch (err) {
    /* The early stop above. Anything else is a real failure and goes on. */
    if (String(err && err.message) !== BAIL) throw err;
  } finally {
    /*
      IN A FINALLY, so an assertion that throws still cleans up. A suite
      that leaves invented leave on real colleagues is worse than no suite.
    */
    try {
      const removed = await sweep(token, year || leave.FIRST_YEAR);
      if (removed) console.log('  (removed ' + removed + ' rows this run made)');
    } catch (e) {
      console.log('  COULD NOT CLEAN UP: ' + (e && e.message));
    }
  }

  /*
    AND THE ASSERTION THAT PROVES IT. Comparing the totals rather than
    counting rows: it catches a row left behind, and also a row deleted
    that should not have been.
  */
  if (baseline) {
    const after = (await api(token, 'GET', '/api/leave/summary?year=' + year)).body;
    const drift = [];
    baseline.allowances.forEach(function (was, i) {
      const now = after.allowances[i];
      if (!near(was.spent, now.spent)) {
        drift.push(was.name + ' spent ' + was.spent + ' -> ' + now.spent);
      }
    });
    baseline.counters.forEach(function (was, i) {
      const now = after.counters[i];
      if (!near(was.total, now.total)) {
        drift.push(was.name + ' ' + was.total + ' -> ' + now.total);
      }
    });
    check('EVERY FIGURE IS BACK WHERE IT STARTED',
          drift.length === 0, drift.join('; '));
  }

  check('AND THE PAGE RAISED NO ERRORS WHILE ALL THAT HAPPENED',
        noise.length === 0, JSON.stringify(noise.slice(0, 3)));

  await browser.close();
  await db.pool.end();

  console.log('');
  console.log('  ' + pass + ' passed, ' + fail + ' failed');
  console.log('');
  process.exit(fail ? 1 : 0);
}


main().catch(async function (err) {
  console.error('');
  console.error('  Died: ' + (err && err.stack || err));
  console.error('');
  console.error('  Rows carrying ' + MARK + ' may be left in the database.');
  console.error('  Running this again sweeps them before it starts.');
  console.error('');
  try { await db.pool.end(); } catch (e) { /* going anyway */ }
  process.exit(1);
});
