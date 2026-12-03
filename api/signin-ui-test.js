/**
 * signin-ui-test.js - the sign-in screen, driven in a real browser.
 * ===========================================================================
 *
 * NEEDS A RUNNING SERVER AND DATABASE.
 *
 *     terminal 3:   npm start
 *     terminal 2:   node signin-ui-test.js
 *
 * ---------------------------------------------------------------------------
 * WHY THIS SUITE EXISTS
 * ---------------------------------------------------------------------------
 *
 * public/signin.js replaces a bare card - two labels, two inputs, a button -
 * that had been pasted into eight pages, with the screen Index.html
 * actually has. Two things could go wrong and neither would throw:
 *
 *   1  the four ids the eight pages write to could stop existing, and every
 *      one of those pages would fail to sign anybody in;
 *   2  the parts that were missing could go on being missing, because
 *      nothing ever looked for them.
 *
 * So this checks the ids first and the screen second.
 *
 * IT DRIVES portal.html, which is the front door and the one page a new
 * Viewer can actually open - signing in as a Viewer on master.html is
 * refused with "masters only", correctly, which makes it the wrong page to
 * prove a sign-up works on.
 *
 * ---------------------------------------------------------------------------
 * IT PUTS THE SWITCH BACK
 * ---------------------------------------------------------------------------
 *
 * app_setting is one row for the whole system and the sign-up line is
 * driven by it, so this reads it, moves it, and restores it in a finally.
 * Everybody it invents is called "Signin Test NNN" and lives in the
 * reserved 2099xxxx block.
 *
 * ---------------------------------------------------------------------------
 * RUN IT MORE THAN TWENTY TIMES IN AN HOUR AND IT WILL FAIL
 * ---------------------------------------------------------------------------
 *
 * Each run really does create an account, and signing up is capped at 25 an
 * hour for the whole system - SIGNUPS_PER_HOUR, a global bucket living in
 * the SERVER's process. The last three checks then fail with "Too many new
 * logins have been created in the last hour", which is the cap working
 * rather than anything broken. It turned up during a mutation sweep, which
 * ran this file twenty-two times in a few minutes.
 *
 * Restart the API and it is clear. The bucket cannot be reset from here:
 * it is a Map in another process, and an endpoint that emptied it would be
 * a way round the cap.
 */

require('dotenv').config();

const db = require('./db');

const BASE = process.env.TEST_BASE_URL || 'http://localhost:3000';
const PAGE = BASE + '/portal.html';

const RUN = String(Math.floor(Math.random() * 90) + 10);
const id = function (n) { return '2099' + RUN + String(n).padStart(2, '0'); };

const FRESH = id(1);     // on the roster, no login - signs up
const NAME = 'Signin Test ';

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (detail ? '   ' + detail : '')); }
}


async function main() {
  let chromium;
  try { chromium = require('playwright').chromium; }
  catch (e) {
    console.log('');
    console.log('  SKIPPED - no browser to drive.');
    console.log('');
    return;
  }

  async function sweep() {
    await db.query(
      `DELETE FROM account WHERE employee_id IN
         (SELECT employee_id FROM team WHERE full_name LIKE $1)`, [NAME + '%']);
    await db.query('DELETE FROM team WHERE full_name LIKE $1', [NAME + '%']);
    await db.query('DELETE FROM auth_log WHERE employee_id = $1', [FRESH]);
  }
  await sweep();
  await db.query('INSERT INTO team (employee_id, full_name) VALUES ($1,$2)',
                 [FRESH, NAME + FRESH.slice(-3)]);

  const wasRow = await db.query(
    "SELECT value FROM app_setting WHERE key = 'signups'");
  const was = wasRow.length ? wasRow[0].value : null;

  async function setSwitch(value) {
    if (value === null) {
      await db.query("DELETE FROM app_setting WHERE key = 'signups'");
    } else {
      await db.query(
        `INSERT INTO app_setting (key, value, changed_by)
         VALUES ('signups', $1, 'signin-ui-test')
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [value]);
    }
  }

  const browser = await chromium.launch();
  const page = await browser.newPage();

  const errors = [];
  page.on('pageerror', function (e) { errors.push(String(e.message)); });
  page.on('console', function (m) {
    if (m.type() === 'error') errors.push('console: ' + m.text());
  });

  /* Every POST to /api/login, so "once, not twice" can be counted. */
  let logins = 0;
  page.on('request', function (r) {
    if (r.method() === 'POST' && r.url().indexOf('/api/login') !== -1) logins++;
  });

  const open = async function (yes) {
    await setSwitch(yes ? 'OPEN' : 'CLOSED');
    await page.goto(PAGE);
    await page.waitForSelector('#signinCard:not([hidden])', { timeout: 20000 });
    await page.waitForTimeout(500);
  };

  try {
    // =====================================================================
    console.log('');
    console.log('  The ids every page writes to');
    // =====================================================================
    await open(false);

    /*
      FIRST, AND ON ITS OWN. Eight pages read these four by name in their
      own signIn() and signedOut(). If signin.js renames one, every page
      in the system stops signing anybody in, and nothing else in this
      file would say so.
    */
    const ids = await page.evaluate(function () {
      return ['employeeId', 'password', 'signinWhy', 'signinGo']
        .filter(function (i) { return document.getElementById(i); });
    });
    check('THE FOUR IDS THE PAGES DEPEND ON ARE ALL STILL THERE',
          ids.length === 4, 'found ' + JSON.stringify(ids));
    check('and the card kept its own id, so hiding and showing it works',
          await page.evaluate(function () {
            const el = document.getElementById('signinCard');
            return Boolean(el) && el.classList.contains('login-screen');
          }),
          'the pages set #signinCard.hidden to put it back');

    // =====================================================================
    console.log('');
    console.log('  What was missing before');
    // =====================================================================
    /*
      EVERY SELECTOR SCOPED TO #signinCard, and that is not tidiness.

      portal.html has its own .brand-mark in the page header, so an
      unscoped querySelector found THAT one and reported "the EAS mark is
      on the card" while the card had no mark at all. The sweep caught
      it: deleting the brand block from signin.js changed nothing here.
      A check that reads the wrong element is worse than no check.
    */
    const card = await page.evaluate(function () {
      const root = document.getElementById('signinCard');
      const q = function (s) { return root.querySelector(s); };
      const t = function (s) { return q(s) ? q(s).textContent.trim() : null; };
      return {
        mark: t('.brand-mark'),
        name: t('.login-brand strong'),
        version: t('.login-brand span'),
        company: t('.login-sub'),
        peeks: root.querySelectorAll('.peek').length,
        form: Boolean(q('#signinForm')),
        autoUser: q('#employeeId') ? q('#employeeId').getAttribute('autocomplete') : null,
        autoPass: q('#password') ? q('#password').getAttribute('autocomplete') : null
      };
    });
    check('the card carries its own brand, not the page header\'s',
          await page.evaluate(function () {
            return document.getElementById('signinCard')
                     .querySelectorAll('.brand-mark').length >= 1;
          }));
    check('the EAS mark is on the card', card.mark === 'EAS', card.mark);
    check('with what you are signing in to, and which version',
          card.name === 'TVL-EAS Database' && card.version === 'v0.1',
          JSON.stringify([card.name, card.version]));
    check('and whose system it is',
          /Tekvision \(BD\) Ltd/.test(String(card.company)) &&
          /Youngone Holdings/.test(String(card.company)), card.company);
    check('THERE IS A WAY TO SEE WHAT YOU TYPED - one per password box',
          card.peeks === 2, String(card.peeks));
    check('the fields are in a real form, so a password manager offers to fill it',
          card.form === true);
    check('and both boxes say what they hold, so it offers the right pair',
          card.autoUser === 'username' && card.autoPass === 'current-password',
          JSON.stringify([card.autoUser, card.autoPass]));

    // =====================================================================
    console.log('');
    console.log('  The reveal');
    // =====================================================================
    await page.fill('#password', 'hunter2-and-more');
    /*
      THE CARET IS PUT IN THE MIDDLE FIRST.

      Pressed with the caret already at the end, this proves nothing: a
      browser that threw it to position 0 and a browser that kept it
      where it was would both have to be wrong for the check to fail.
      Starting from the middle makes "it was moved to the end" a thing
      only the code under test does. The sweep found this - deleting
      setSelectionRange changed nothing while the caret started at the
      end.
    */
    await page.evaluate(function () {
      const i = document.getElementById('password');
      i.focus();
      i.setSelectionRange(3, 3);
    });
    await page.click('.peek[data-peek="password"]');
    const shown = await page.evaluate(function () {
      const i = document.getElementById('password');
      const b = document.querySelector('.peek[data-peek="password"]');
      return { type: i.type, caret: i.selectionStart, len: i.value.length,
               on: b.classList.contains('is-on'),
               pressed: b.getAttribute('aria-pressed'),
               label: b.getAttribute('aria-label') };
    });
    check('pressing the eye shows the password', shown.type === 'text',
          shown.type);
    check('AND THE CURSOR STAYS AT THE END, so typing on carries on where ' +
          'it left off rather than at the front',
          shown.caret === shown.len,
          'caret ' + shown.caret + ' of ' + shown.len);
    check('and the button says it is on, for a screen reader too',
          shown.on === true && shown.pressed === 'true' &&
          /hide/i.test(String(shown.label)),
          JSON.stringify(shown));

    await page.click('.peek[data-peek="password"]');
    check('and pressing it again hides it',
          await page.evaluate(function () {
            return document.getElementById('password').type === 'password';
          }));
    await page.fill('#password', '');

    // =====================================================================
    console.log('');
    console.log('  Nothing to say draws nothing');
    // =====================================================================
    check('AN EMPTY ERROR BOX IS NOT A BARE RED BAR',
          await page.evaluate(function () {
            const el = document.getElementById('signinWhy');
            return el.textContent === '' &&
                   getComputedStyle(el).display === 'none';
          }),
          'every page clears this to "" before a retry');

    await page.fill('#employeeId', FRESH);
    await page.fill('#password', 'definitely-wrong');
    await page.click('#signinGo');
    await page.waitForTimeout(1200);
    check('and a real one is shown',
          await page.evaluate(function () {
            const el = document.getElementById('signinWhy');
            return el.textContent.length > 0 &&
                   getComputedStyle(el).display !== 'none';
          }),
          await page.textContent('#signinWhy'));

    // =====================================================================
    console.log('');
    console.log('  Enter, once');
    // =====================================================================
    /*
      The inputs are in a form AND most pages bind Enter on the inputs
      themselves. Both fire. They must not add up to two sign-in attempts,
      because the server counts them and locks the account out.
    */
    await page.fill('#employeeId', FRESH);
    await page.fill('#password', 'also-wrong');
    logins = 0;
    await page.press('#password', 'Enter');
    await page.waitForTimeout(1500);
    check('PRESSING ENTER SIGNS IN ONCE, NOT TWICE',
          logins === 1,
          logins + ' attempts - the server counts these and locks the ' +
          'account after a few');

    // =====================================================================
    console.log('');
    console.log('  The way in for somebody with no login');
    // =====================================================================
    check('while sign-ups are closed there is no button offering one',
          await page.evaluate(function () {
            const l = document.getElementById('signinSignupLine');
            return Boolean(l) && l.hidden;
          }),
          'a button that only ever says no is worse than no button');
    check('and the card says what to do instead',
          await page.evaluate(function () {
            const l = document.getElementById('signinClosedLine');
            return Boolean(l) && !l.hidden && /ask the EAS team/i.test(l.textContent);
          }));

    await open(true);
    check('OPENING THE DOOR PUTS THE LINE ON THE CARD',
          await page.evaluate(function () {
            const l = document.getElementById('signinSignupLine');
            return Boolean(l) && !l.hidden;
          }),
          'this is read from /api/signups with no token at all');
    check('and the closed note goes away',
          await page.evaluate(function () {
            return document.getElementById('signinClosedLine').hidden;
          }));

    await page.fill('#employeeId', FRESH);
    await page.click('#signinSignup');
    await page.waitForTimeout(400);
    const setup = await page.evaluate(function () {
      const q = function (s) { return document.querySelector(s); };
      return {
        shown: !q('#setupCard').hidden,
        signinGone: q('#signinMain').hidden,
        carried: q('#setupId').value,
        focus: document.activeElement ? document.activeElement.id : null
      };
    });
    check('the create-login card opens', setup.shown && setup.signinGone,
          JSON.stringify(setup));
    check('AND THE EMPLOYEE ID THEY ALREADY TYPED COMES WITH THEM',
          setup.carried === FRESH, setup.carried);
    check('with the cursor in the first thing they have not filled in',
          setup.focus === 'setupName', setup.focus);

    // ---- a refusal keeps them on the card, with the reason ---------------
    await page.fill('#setupName', 'Signin Test ' + FRESH.slice(-3));
    await page.fill('#setupId', '20417777');     // not in the directory
    await page.fill('#setupPass', 'my-own-password');
    await page.click('#setupGo');
    await page.waitForTimeout(1500);
    check('AN ID THAT IS NOT IN THE DIRECTORY IS REFUSED IN PLAIN WORDS',
          await page.evaluate(function () {
            const e = document.getElementById('setupError');
            return /directory/i.test(e.textContent);
          }),
          await page.textContent('#setupError'));
    check('and they are still on the card, with what they typed',
          await page.evaluate(function () {
            return !document.getElementById('setupCard').hidden &&
                   document.getElementById('setupName').value !== '';
          }),
          'a refusal that empties the form makes them start again');
    check('and the button works again, rather than staying disabled',
          await page.evaluate(function () {
            return document.getElementById('setupGo').disabled === false;
          }));

    // ---- back, and then the real thing -----------------------------------
    await page.click('#setupBack');
    await page.waitForTimeout(300);
    check('Back to sign in returns to the card',
          await page.evaluate(function () {
            return document.getElementById('setupCard').hidden &&
                   !document.getElementById('signinMain').hidden;
          }));

    await page.click('#signinSignup');
    await page.waitForTimeout(300);
    await page.fill('#setupName', 'Signin Test ' + FRESH.slice(-3));
    await page.fill('#setupId', FRESH);
    await page.fill('#setupPass', 'my-own-password');
    await page.click('#setupGo');
    await page.waitForSelector('#portalRoot:not([hidden])', { timeout: 20000 })
      .catch(function () { /* reported below */ });
    await page.waitForTimeout(600);

    check('CREATING A LOGIN SIGNS THEM STRAIGHT IN - no second form',
          await page.evaluate(function () {
            return !document.getElementById('portalRoot').hidden &&
                   document.getElementById('signinCard').hidden;
          }),
          await page.textContent('#setupError'));
    check('and the portal knows who they are',
          (await page.textContent('#portalWho')).trim() === FRESH,
          await page.textContent('#portalWho'));

    const made = (await db.query(
      'SELECT role, full_name FROM account WHERE employee_id = $1',
      [FRESH]))[0];
    check('they are in the database as a Viewer',
          made && made.role === 'USER', made && made.role);

    // =====================================================================
    console.log('');
    console.log('  Nothing on fire');
    // =====================================================================
    /*
      TWO 401s ARE EXPECTED AND ARE ACCOUNTED FOR BY NAME, not by
      loosening the watch. This file signs in with the wrong password
      twice on purpose - once by button, once by Enter - and a browser
      logs every failed fetch to the console, so they arrive here looking
      like faults. Counted exactly: a third one, or a 401 that is not a
      failed resource load, still fails this.
    */
    const expected401 = errors.filter(function (e) {
      return /Failed to load resource.*401/.test(e);
    });
    check('the two deliberate wrong passwords came back as 401 and nothing ' +
          'worse',
          expected401.length === 2, JSON.stringify(expected401));
    const unexplained = errors.filter(function (e) {
      return !/Failed to load resource.*401/.test(e);
    });
    check('the screen threw nothing else', unexplained.length === 0,
          JSON.stringify(unexplained.slice(0, 3)));
  } finally {
    await browser.close();
    await setSwitch(was);
    await sweep();
  }

  const after = await db.query(
    "SELECT value FROM app_setting WHERE key = 'signups'");
  check('and the switch is back as it was',
        (after.length ? after[0].value : null) === was,
        'was ' + was + ', now ' + (after.length ? after[0].value : null));
  check('and nobody this file invented is left behind',
        (await db.query(
          'SELECT count(*)::int AS n FROM team WHERE full_name LIKE $1',
          [NAME + '%']))[0].n === 0);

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
  try { await db.pool.end(); } catch (e) { /* best effort */ }
  process.exit(1);
});
