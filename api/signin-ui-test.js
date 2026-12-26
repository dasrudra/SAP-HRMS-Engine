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
 * Each run really does create an account AND send one message from the
 * sign-in page, and both are capped for the whole system: 25 sign-ups an
 * hour (SIGNUPS_PER_HOUR) and 20 unverified messages (UNVERIFIED_PER_HOUR),
 * each a global bucket living in the SERVER's process. The checks then fail
 * with "Too many new logins have been created in the last hour" or "The
 * sign-in message box is busy at the moment", which is the cap working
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
    /*
      msg_thread.person is plain text, not a foreign key - deliberately,
      because a sign-in-page message records what somebody TYPED and may
      name an ID that does not exist. So deleting the person does not take
      the thread with it, and the messenger block below writes one.
    */
    await db.query('DELETE FROM msg_thread WHERE person = $1', [FRESH]);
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

    /*
      THE SENTENCE ITSELF, AND NOT MERELY THAT THERE IS ONE.

      The check above asked only whether the box had something in it. It
      had: the word 'signed out'. /api/login answers a wrong password with
      401 and 'wrong employee ID or password', and every page's request()
      caught 401 before reading the body, threw that sentence away and
      reported a session ending instead.

      So somebody who mistyped their password was told 'signed out' - which
      names no cause, suggests no fix, and reads like a fault in the system
      rather than a typo. It survived this suite because a wrong message is
      the same length as a right one, and length was all that was asked.
    */
    const said = await page.textContent('#signinWhy');
    check('IT SAYS THE PASSWORD IS WRONG, which is what actually happened',
          /wrong employee ID or password/i.test(said), said);
    check('  and NOT "signed out", which is a different thing entirely',
          !/signed out/i.test(said), said);

    /*
      AND THE SAME IN THE SEVEN PAGES THIS SUITE DOES NOT DRIVE.

      The sign-in CARD is shared - signin.js builds one card for all eight
      pages - but each page keeps its own request(), so each page has its
      own copy of this guard. This suite drives portal.html, so putting the
      bug back in kpi1.html left it at full marks: proved by doing exactly
      that.

      Driving all eight here would cost eight more browser runs to assert
      one line. Reading the line is enough, and it cannot be fooled by a
      page this suite never opens.
    */
    const fs = require('fs');
    const path = require('path');
    const pages = ['compare', 'help', 'kpi1', 'kpi2',
                   'master', 'portal', 'summary', 'uploads'];
    const unguarded = pages.filter(function (name) {
      const src = fs.readFileSync(
        path.join(__dirname, 'public', name + '.html'), 'utf8');
      const guards = src.match(/if \(res\.status === 401[^)]*\)/g) || [];
      return guards.length !== 1 ||
             guards[0].indexOf("path !== '/api/login'") === -1;
    });
    check('EVERY PAGE LETS THE SIGN-IN CALL\'S OWN 401 THROUGH',
          unguarded.length === 0,
          unguarded.join(', ') || 'all eight');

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
    await page.waitForTimeout(700);
    const turned = await page.evaluate(function () {
      const mid = function (r) { return r.left + r.width / 2; };
      const at = function (id) {
        const n = document.getElementById(id);
        return { x: n.getBoundingClientRect(), v: getComputedStyle(n).visibility,
                 o: getComputedStyle(n).opacity }; };
      const pane = at('signinGlass').x;
      const lit = document.querySelector('.login-lit').getBoundingClientRect();
      return { form: at('setupCard'), hello: at('setupHello'),
               was: at('signinMain').v + at('signinHello').v,
               right: at('setupCard').x.left >= mid(pane) - 1,
               lit: Math.abs(mid(pane) - lit.right) < 40 };
    });
    check('AND THE PANE TURNS ROUND: the form on the right, the lit panel left',
          turned.right && turned.lit && turned.form.v === 'visible' &&
          turned.form.o === '1' && turned.hello.v === 'visible' &&
          turned.was === 'hiddenhidden', JSON.stringify(turned));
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
    console.log('  The messenger bar');
    // =====================================================================
    /*
      THE ONLY WAY SOMEBODY WHO CANNOT SIGN IN REACHES THE TEAM. They have
      no other route: they cannot sign in to ask why they cannot sign in.
      Until this was built the answer was to find somebody's phone number.

      Driven from a fresh page because the checks above signed somebody in,
      and the bar follows the sign-in card.
    */
    await page.goto(PAGE);
    /*
      THE TOKEN FROM THE SIGN-UP ABOVE IS CLEARED FIRST. The page keeps it
      in sessionStorage and signs itself back in on load, which would hide
      the card - and the bar with it - before this block could look at
      either.
    */
    await page.evaluate(function () {
      try { sessionStorage.clear(); } catch (e) { /* fine */ }
    });
    await page.goto(PAGE);
    await page.waitForSelector('#signinCard:not([hidden])', { timeout: 20000 });
    await page.waitForTimeout(600);

    check('the bar is on the sign-in page',
          await page.evaluate(function () {
            const m = document.getElementById('msgr');
            return Boolean(m) && !m.hidden;
          }));
    check('AND IT IS ABOVE THE SIGN-IN SCREEN, which covers the viewport',
          await page.evaluate(function () {
            const m = Number(getComputedStyle(
              document.getElementById('msgr')).zIndex);
            const card = Number(getComputedStyle(
              document.getElementById('signinCard')).zIndex);
            return m > card;
          }),
          'at a lower z-index it is correct and completely invisible on the ' +
          'one screen it matters most on');
    check('it starts shut', await page.evaluate(function () {
            return document.getElementById('msgrPanel').hidden;
          }));
    check('AND THE FAQ IS NOT FETCHED UNTIL SOMEBODY OPENS IT - most people ' +
          'never do',
          await page.evaluate(function () {
            return document.getElementById('msgrFaq').innerHTML === '';
          }));

    await page.click('#msgrBar');
    await page.waitForTimeout(900);
    check('pressing it opens the panel',
          await page.evaluate(function () {
            return !document.getElementById('msgrPanel').hidden;
          }));
    check('and the published questions arrive, with no token at all',
          await page.evaluate(function () {
            return document.querySelectorAll('#msgrFaq .faq-item').length > 0;
          }),
          String(await page.evaluate(function () {
            return document.querySelectorAll('#msgrFaq .faq-item').length;
          })) + ' questions');
    /*
      A QUESTION IS TEXT, NOT MARKUP.

      The FAQ is edited in a spreadsheet by whoever maintains it and
      drawn on a page anybody can reach without signing in. Real
      questions contain no angle brackets, so taking the escaping out
      changes nothing anybody can see - which the sweep proved by doing
      exactly that and watching every check pass.

      Handed straight to paintFaq rather than written into the faq
      table: this is about the rendering, and a test that put
      "<img onerror=...>" into a live FAQ and then had to remember to
      take it out again is a worse risk than the one it checks.
    */
    const escaped = await page.evaluate(function () {
      window.easMessenger.paintFaq([{
        question: '<img src=x onerror="window.__ESCAPED_FAIL=1">',
        answer: '<b>bold</b>'
      }]);
      const list = document.getElementById('msgrFaq');
      return {
        images: list.querySelectorAll('img').length,
        bolds: list.querySelectorAll('b').length,
        text: list.textContent.indexOf('<img src=x') !== -1,
        fired: Boolean(window.__ESCAPED_FAIL)
      };
    });
    check('A QUESTION WITH MARKUP IN IT IS SHOWN AS TEXT, not run',
          escaped.images === 0 && escaped.bolds === 0 &&
          escaped.text === true && escaped.fired === false,
          JSON.stringify(escaped));

    // Put the real ones back for the checks below.
    await page.evaluate(function () { window.easMessenger.loadFaq(); });
    await page.reload();
    await page.waitForTimeout(600);
    await page.click('#msgrBar');
    await page.waitForTimeout(900);

    check('it says where a reply can and cannot go, before they write',
          await page.evaluate(function () {
            const el = document.querySelector('#msgrList .msgr-empty');
            return Boolean(el) && /cannot come back/i.test(el.textContent);
          }),
          'implying an answer will appear here is how somebody sits waiting');
    check('and asks for an employee ID, since there is no session to read one from',
          await page.evaluate(function () {
            return Boolean(document.getElementById('msgrId'));
          }));
    /*
      THE SUBJECT BOX IS IN THE MARKUP AND PUT AWAY, not absent. The same
      widget serves the signed-in panel now, where a new query does have a
      subject; signed out there is nowhere to put one - sendUnverifiedMessage
      takes an ID, a message and a name - so it is hidden rather than drawn
      and thrown away.
    */
    check('but no subject box, because there is nowhere for one to go',
          await page.evaluate(function () {
            const el = document.getElementById('msgrSubjectWrap');
            return Boolean(el) && el.hidden === true;
          }),
          'sendUnverifiedMessage takes an ID, a message and a name');
    check('and no paperclip either, for the same reason',
          await page.evaluate(function () {
            return document.getElementById('msgrClip').hidden === true;
          }));

    // ---- sending ---------------------------------------------------------
    const MSG = 'I cannot sign in - my password stopped working today.';
    await page.fill('#msgrText', MSG);
    await page.click('#msgrSend');
    await page.waitForTimeout(1200);
    check('SENDING WITHOUT AN EMPLOYEE ID IS REFUSED, and says which one',
          /employee ID/i.test(await page.textContent('#msgrNote')),
          await page.textContent('#msgrNote'));
    check('AND WHAT THEY WROTE IS STILL THERE',
          (await page.inputValue('#msgrText')) === MSG,
          'a refusal that empties the box loses the message');

    await page.fill('#msgrId', FRESH);
    await page.fill('#msgrName', 'Signin Test ' + FRESH.slice(-3));
    await page.click('#msgrSend');
    await page.waitForTimeout(1500);
    check('with one, it sends',
          /Sent to the EAS team/i.test(await page.textContent('#msgrNote')),
          await page.textContent('#msgrNote'));
    check('and the note is the server\'s own sentence about the reply, not a ' +
          'cheerful one of ours',
          /cannot come back/i.test(await page.textContent('#msgrNote')),
          await page.textContent('#msgrNote'));
    check('and the box is emptied, now that it has gone',
          (await page.inputValue('#msgrText')) === '');

    const landed = await db.query(
      `SELECT t.verified, l.body FROM msg_thread t
         JOIN msg_line l ON l.thread_id = t.thread_id
        WHERE t.person = $1`, [FRESH]);
    check('IT IS IN THE TEAM\'S INBOX', landed.length === 1 &&
          landed[0].body === MSG, JSON.stringify(landed));
    check('marked unverified, because an ID somebody typed is not who they are',
          landed.length === 1 && landed[0].verified === false,
          JSON.stringify(landed.map(function (r) { return r.verified; })));

    // ---- and it goes away once they are in -------------------------------
    /*
      SIGNING IN TURNS IT INTO THE OTHER PANEL rather than taking it away.

      This check used to assert that the bar disappeared, and that was
      right while the signed-in widget did not exist: a bar left up would
      have offered a box posting to the sign-in endpoint, filing a
      verified person's message as a stranger's. The widget exists now,
      so the bar stays and changes - the employee ID box goes, because
      the server takes the ID from the token.

      widgets-ui-test.js covers what it becomes. All this needs to know
      is that it did not stay the signed-out one.
    */
    await page.fill('#employeeId', FRESH);
    await page.fill('#password', 'my-own-password');
    await page.click('#signinGo');
    await page.waitForSelector('#portalRoot:not([hidden])', { timeout: 20000 })
      .catch(function () { /* reported below */ });
    await page.waitForTimeout(1200);
    check('AND ONCE THEY ARE SIGNED IN THE EMPLOYEE ID BOX GOES, so a ' +
          'message cannot be sent in somebody else\'s name',
          await page.evaluate(function () {
            return document.getElementById('msgr').hidden === false &&
                   document.getElementById('msgrIdWrap').hidden === true &&
                   window.easMessenger.signedIn() === true;
          }),
          'the server takes the ID from the session token instead');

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
    /*
      And one 400: the message sent on purpose with no employee ID, which
      the endpoint refuses. Counted exactly, for the same reason - a
      second one, from anywhere, still fails this.
    */
    const expected400 = errors.filter(function (e) {
      return /Failed to load resource.*400/.test(e);
    });
    check('and the message sent with no employee ID came back as one 400',
          expected400.length === 1, JSON.stringify(expected400));
    const unexplained = errors.filter(function (e) {
      return !/Failed to load resource.*(400|401)/.test(e);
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

  // =======================================================================
  console.log('');
  console.log('  Choosing a password after a reset');
  // =======================================================================
  /*
    THE CARD THAT WAS NEVER SHOWN TO ANYBODY.

    A reset leaves the password as a word the master reads down the
    phone, and the person is supposed to meet a card asking them to
    pick one of their own. /api/portal/boot has always SENT mustChange
    and portal.html has never read it - the dashboard pages got the
    card from shell.js, and the portal is its own shell with no
    shell.js at all.

    So for everybody whose first screen is the portal, and that is
    everybody, the card did not exist. They signed in on the shared
    word and went on using it. Reported as "a new password setting
    option didn't appear", which is exactly what it was.

    It is driven here on the portal, where it was missing, and the
    password is actually set through it - because a card that appears
    and cannot save is the same bug one step later.
  */
  /*
    THE ROSTER ROW IS PUT BACK FIRST. The sweep above has just taken it
    away - account has a foreign key to team, so inserting a login for
    somebody no longer on the directory fails outright, which is how
    this section died the first time it ran.
  */
  await db.query('INSERT INTO team (employee_id, full_name) VALUES ($1,$2) ' +
                 'ON CONFLICT (employee_id) DO NOTHING',
                 [FRESH, NAME + FRESH.slice(-3)]);
  await db.query(
    `INSERT INTO account (employee_id, password_hash, role, must_change)
     VALUES ($1, $2, 'USER', true)
     ON CONFLICT (employee_id) DO UPDATE
        SET password_hash = EXCLUDED.password_hash, must_change = true`,
    [FRESH, require('./password').hashPassword('easuser')]);

  /*
    ITS OWN BROWSER. The one above is closed in a finally that runs
    before this section, so reusing it died with "Target page, context
    or browser has been closed" - a message that says nothing about
    which of the two it was.
  */
  const mcBrowser = await chromium.launch();
  const mcPage = await mcBrowser.newPage();
  const mcBroke = [];
  mcPage.on('pageerror', function (e) { mcBroke.push(String(e).slice(0, 110)); });
  await mcPage.goto(PAGE);
  await mcPage.fill('#employeeId', FRESH);
  await mcPage.fill('#password', 'easuser');
  await mcPage.click('#signinGo');
  await mcPage.waitForTimeout(2800);

  const card = await mcPage.evaluate(function () {
    const box = document.getElementById('shellMustChange');
    if (!box) return null;
    const ink = function (sel) {
      const el = document.querySelector(sel);
      if (!el) return null;
      const cs = getComputedStyle(el);
      return { border: cs.borderTopWidth + ' ' + cs.borderTopColor,
               bg: cs.backgroundColor };
    };
    return {
      title: (document.getElementById('mcTitle') || {}).textContent || '',
      fields: ['mcCurrent', 'mcNext', 'mcConfirm']
        .filter(function (i) { return !!document.getElementById(i); }).length,
      button: !!document.getElementById('mcGo'),
      boxes: ['#mcCurrent', '#mcNext', '#mcConfirm'].map(ink)
    };
  });

  check('THE CARD APPEARS ON THE PORTAL, where it never used to',
        !!card && /choose a password/i.test(card.title),
        card ? card.title : '(no card at all)');
  check('  with all three boxes and the button',
        !!card && card.fields === 3 && card.button,
        card ? card.fields + ' field(s)' : '-');

  /*
    AND THE BOXES ARE VISIBLE, which is its own bug and was hidden by
    the first. The rules asked for var(--line) and var(--card); app.css
    defines neither, so the border resolved to nothing and the
    background to transparent - three inputs, only the focused one
    visible. It had been that way since the card was written, and
    nobody had seen it because the card was never shown.
  */
  const unseen = (card ? card.boxes : []).filter(function (b) {
    return !b || !/^1px/.test(b.border) || /rgba\(0, 0, 0, 0\)/.test(b.bg);
  });
  check('  AND EVERY BOX IS ACTUALLY DRAWN, not transparent on transparent',
        !!card && unseen.length === 0,
        JSON.stringify(card ? card.boxes : null));

  await mcPage.fill('#mcCurrent', 'easuser');
  await mcPage.fill('#mcNext', 'Portal-Pick-55');
  await mcPage.fill('#mcConfirm', 'Portal-Pick-55');
  await mcPage.click('#mcGo');
  await mcPage.waitForTimeout(2800);

  check('AND THE PASSWORD IS ACTUALLY SET THROUGH IT',
        (await db.query(
          'SELECT must_change FROM account WHERE employee_id = $1',
          [FRESH]))[0].must_change === false);
  check('  and the card takes itself away afterwards',
        await mcPage.evaluate(function () {
          return !document.getElementById('shellMustChange');
        }));
  check('  and nothing on the page threw on the way',
        mcBroke.length === 0, mcBroke.join(' | '));

  await mcPage.close();
  await mcBrowser.close();
  await db.query('DELETE FROM account WHERE employee_id = $1', [FRESH]);
  await db.query('DELETE FROM auth_log WHERE employee_id = $1', [FRESH]);
  await db.query('DELETE FROM team WHERE employee_id = $1', [FRESH]);
  check('  and this section leaves nothing behind either',
        (await db.query(
          'SELECT count(*)::int AS n FROM team WHERE employee_id = $1',
          [FRESH]))[0].n === 0);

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
