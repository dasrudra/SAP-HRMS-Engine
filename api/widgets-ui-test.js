/**
 * widgets-ui-test.js - the two floating corners, signed in.
 * ===========================================================================
 *
 * NEEDS A RUNNING SERVER AND DATABASE.
 *
 *     terminal 3:   npm start
 *     terminal 2:   node widgets-ui-test.js
 *
 * ---------------------------------------------------------------------------
 * WHAT IS UNDER TEST
 * ---------------------------------------------------------------------------
 *
 * Two widgets that float over every screen, in opposite corners, and are
 * each shown in exactly one session state:
 *
 *   messenger.js   bottom right. Signed OUT it is one message to the team;
 *                  signed IN it is every query of theirs, the replies, and
 *                  a paperclip. signin-ui-test.js covers the signed-out
 *                  half; this file covers the other one.
 *   sla.js         bottom left. Signed IN only - these are internal
 *                  documents and App.html hides the button on sign-out
 *                  because "leaving it over the sign-in card would hand
 *                  them to somebody who has just been locked out".
 *
 * TWO THINGS GET THE MOST ATTENTION HERE, because they are the ones that
 * would be quietly wrong rather than visibly broken:
 *
 *   1  the employee ID box must NOT be on the signed-in composer. With it,
 *      a message could be sent in somebody else's name; the server takes
 *      the ID from the token instead.
 *   2  signing out must empty the panel. Somebody else may be in front of
 *      this screen next, and a panel still holding the last person's
 *      conversations is showing them to whoever signs in after.
 *
 * It creates its own people in the reserved 2099xxxx block, all called
 * "Widget Test NNN", and clears up on the way out.
 */

require('dotenv').config();

const db = require('./db');
const auth = require('./auth');
const service = require('./service-levels');

const BASE = process.env.TEST_BASE_URL || 'http://localhost:3000';
const PAGE = BASE + '/portal.html';

const RUN = String(Math.floor(Math.random() * 90) + 10);
const id = function (n) { return '2099' + RUN + String(n).padStart(2, '0'); };

const ASKER = id(1);     // signs in and writes
const TEAM  = id(2);     // the admin who answers
const NAME = 'Widget Test ';

/* A real PNG, one pixel, so the browser has something to decode. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmM' +
  'IQAAAABJRU5ErkJggg==', 'base64');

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

  const ours = [ASKER, TEAM];

  async function sweep() {
    await db.query('DELETE FROM msg_thread WHERE person = ANY($1)', [ours]);
    await db.query(
      `DELETE FROM msg_thread WHERE person IN
         (SELECT employee_id FROM team WHERE full_name LIKE $1)`, [NAME + '%']);
    await db.query(
      `DELETE FROM account WHERE employee_id IN
         (SELECT employee_id FROM team WHERE full_name LIKE $1)`, [NAME + '%']);
    await db.query('DELETE FROM team WHERE full_name LIKE $1', [NAME + '%']);
    await db.query('DELETE FROM auth_log WHERE employee_id = ANY($1)', [ours]);
  }
  await sweep();

  const noLogin = 'scrypt$65536$8$1$00$00';
  for (const [who, role] of [[ASKER, 'USER'], [TEAM, 'ADMIN']]) {
    await db.query(
      `INSERT INTO team (employee_id, full_name, designation, department)
       VALUES ($1, $2, 'Fixture', 'EAS')`, [who, NAME + who.slice(-3)]);
    await db.query(
      `INSERT INTO account (employee_id, password_hash, role, must_change,
                            full_name)
       VALUES ($1,$2,$3,false,$4)`,
      [who, noLogin, role, NAME + who.slice(-3)]);
  }

  const tAsker = auth.signToken(ASKER, 'USER');
  const tTeam = auth.signToken(TEAM, 'ADMIN');

  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });

  const errors = [];
  page.on('pageerror', function (e) { errors.push(String(e.message)); });
  page.on('console', function (m) {
    if (m.type() === 'error') errors.push('console: ' + m.text());
  });

  const call = function (method, path, tok, body) {
    return page.evaluate(async function (a) {
      const opts = { method: a.method, headers: {} };
      if (a.tok) opts.headers.Authorization = 'Bearer ' + a.tok;
      if (a.body !== null) {
        opts.headers['Content-Type'] = 'application/json';
        opts.body = JSON.stringify(a.body);
      }
      const r = await fetch(a.path, opts);
      let j = null;
      try { j = await r.json(); } catch (e) { j = null; }
      return { code: r.status, body: j };
    }, { method: method, path: path, tok: tok || '',
         body: body === undefined ? null : body });
  };

  const signIn = async function () {
    await page.goto(PAGE);
    await page.evaluate(function (t) {
      sessionStorage.setItem('easToken', t);
    }, tAsker);
    await page.goto(PAGE);
    await page.waitForSelector('#portalRoot:not([hidden])', { timeout: 20000 });
    await page.waitForTimeout(900);
  };

  try {
    // =====================================================================
    console.log('');
    console.log('  Which corner is occupied when');
    // =====================================================================
    await page.goto(PAGE);
    await page.waitForSelector('#signinCard:not([hidden])', { timeout: 20000 });
    await page.waitForTimeout(700);

    check('SIGNED OUT, THE SLA BUTTON IS NOT THERE',
          await page.evaluate(function () {
            return document.getElementById('slaFab').hidden === true;
          }),
          'these are internal documents - a signed agreement between two ' +
          'companies does not sit over the sign-in card');
    check('and the messenger is, because that is who needs it',
          await page.evaluate(function () {
            return document.getElementById('msgr').hidden === false;
          }));

    const shut = await call('GET', '/api/service', '');
    check('AND THE ENDPOINT BEHIND IT REFUSES WITHOUT A TOKEN',
          shut.code === 401, 'got ' + shut.code +
          ' - hiding a button is a courtesy, not a control');

    await signIn();
    check('signed in, the SLA button appears',
          await page.evaluate(function () {
            return document.getElementById('slaFab').hidden === false;
          }));
    check('AND THE MESSENGER IS STILL THERE, in the other corner',
          await page.evaluate(function () {
            return document.getElementById('msgr').hidden === false;
          }),
          'both are floating circles over the same scroll area; in the ' +
          'same corner one would cover the other');
    check('and they really are in opposite corners',
          await page.evaluate(function () {
            const a = document.getElementById('slaFab').getBoundingClientRect();
            const b = document.getElementById('msgr').getBoundingClientRect();
            return a.left < window.innerWidth / 2 &&
                   b.right > window.innerWidth / 2;
          }));

    // =====================================================================
    console.log('');
    console.log('  The service layers card');
    // =====================================================================
    /*
      An empty box since the port began: portal.html draws the frame and
      says it is "drawn by renderServiceLayers() in App.html", which was
      never ported.
    */
    const card = await page.evaluate(function () {
      const host = document.getElementById('layerStack');
      return {
        rows: host.querySelectorAll('.layer-row').length,
        numbers: Array.prototype.slice.call(
          host.querySelectorAll('.layer-no')).map(function (n) {
            return n.textContent.trim(); }),
        internal: host.querySelectorAll('.layer-flag').length,
        text: host.textContent.replace(/\s+/g, ' ')
      };
    });
    check('THE CARD IS FILLED NOW, one row per layer',
          card.rows === 3, String(card.rows));
    check('numbered 1, 2, 3', card.numbers.join(',') === '1,2,3',
          card.numbers.join(','));
    check('with the layer each KPI answers for',
          /Incident & Emergency Management/.test(card.text) &&
          /Service Availability/.test(card.text) &&
          /Service Requests/.test(card.text), card.text.slice(0, 120));
    check('AND KPI 2 MARKED INTERNAL, exactly once - a front page listing ' +
          'it silently beside three approved ones would overstate what is ' +
          'signed off',
          card.internal === 1, String(card.internal));

    /*
      THE LAYERS ARE DERIVED AND THE AGREEMENT IS QUOTED, and they have to
      agree. Config.gs keeps them separate on purpose - "a quotation that
      silently reworded itself when a KPI moved would be the wrong kind of
      clever" - so something has to reconcile them, and this is it.
    */
    const got = await call('GET', '/api/service', tAsker);
    check('the derived layers and the signed agreement still describe the ' +
          'same three',
          got.body && got.body.check && got.body.check.ok === true,
          JSON.stringify(got.body && got.body.check));
    check('and the server agrees with the module',
          JSON.stringify(got.body.layers) === JSON.stringify(service.layers()));

    /*
      TWO THINGS THE REAL DATA CANNOT SHOW.

      KPI_LIST holds each KPI once and the agreement currently matches it,
      so the dedupe and the reconciliation are both correct and both
      invisible: a sweep deleted each of them and all 48 checks still
      passed. layers() takes the list as an argument for exactly this, and
      nothing in the application passes one.
    */
    const twice = service.layers([
      { id: 'KPI1', layer: 3, slaLayer: 'Layer 3: Service Requests',
        shortName: 'Resolution Time', policy: true },
      { id: 'KPI1', layer: 3, slaLayer: 'Layer 3: Service Requests',
        shortName: 'Resolution Time, other standard', policy: true }
    ]);
    check('THE SAME KPI UNDER ONE LAYER IS COUNTED ONCE',
          twice.length === 1 && twice[0].kpis.length === 1,
          'KPI 1 is scored against two standards, and the card said layer ' +
          '3 had three KPIs in it');

    const wrong = service.checkLayers([
      { id: 'KPI1', layer: 1, slaLayer: 'Layer 1: Something Else',
        shortName: 'Resolution Time', policy: true }
    ]);
    check('AND A DISAGREEMENT WITH THE SIGNED AGREEMENT IS REPORTED',
          wrong.ok === false &&
          wrong.problems.some(function (p) { return /Something Else/.test(p); }),
          JSON.stringify(wrong));
    check('naming both the layer that is missing and the title that moved',
          wrong.problems.length >= 2, JSON.stringify(wrong.problems));

    // =====================================================================
    console.log('');
    console.log('  The two sheets');
    // =====================================================================
    await page.click('#slaBtn');
    await page.waitForTimeout(350);
    check('pressing the button offers two choices, with words on them',
          await page.evaluate(function () {
            const c = document.querySelectorAll('.sla-choice');
            return c.length === 2 &&
                   /Service levels/.test(c[0].textContent) &&
                   /SLA/.test(c[1].textContent);
          }),
          '"Service levels" and "SLA" are not things an icon can say');

    await page.click('[data-sheet="levels"]');
    await page.waitForTimeout(500);
    const levels = await page.evaluate(function () {
      return {
        title: document.getElementById('slaSheetTitle').textContent,
        cards: document.querySelectorAll('.lvl').length,
        items: document.querySelectorAll('.lvl-list > li').length,
        sub: document.querySelectorAll('.lvl-sub li').length,
        locked: document.body.style.overflow
      };
    });
    check('Service levels opens with one card per level',
          levels.title === 'Service levels' && levels.cards === 3,
          JSON.stringify(levels));
    check('and the 1st level keeps its sub-list - the four user-ID jobs',
          levels.sub === 4, String(levels.sub));
    check('AND THE PAGE BEHIND IT STOPS SCROLLING',
          levels.locked === 'hidden',
          'otherwise the wheel scrolls the page and the sheet looks stuck ' +
          'to something moving');

    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    check('Escape closes it and gives the page back',
          await page.evaluate(function () {
            return document.getElementById('slaSheet').hidden === true &&
                   document.body.style.overflow === '';
          }));
    check('and the focus goes back to the button that opened it',
          await page.evaluate(function () {
            return document.activeElement &&
                   document.activeElement.id === 'slaBtn';
          }),
          'which is where somebody not using a mouse left off');

    await page.click('#slaBtn');
    await page.waitForTimeout(300);
    await page.click('[data-sheet="sla"]');
    await page.waitForTimeout(500);
    const sla = await page.evaluate(function () {
      return {
        title: document.getElementById('slaSheetTitle').textContent,
        layers: document.querySelectorAll('.sla-layer').length,
        heads: document.querySelectorAll('.sla-row.is-head').length,
        rows: document.querySelectorAll('.sla-row').length,
        span: document.querySelectorAll('.sla-row .is-span').length,
        text: document.getElementById('slaSheetBody').textContent
      };
    });
    check('the agreement opens, one block per layer',
          sla.title === 'Service Level Agreement' && sla.layers === 3,
          JSON.stringify([sla.title, sla.layers]));
    check('with a headings row and eleven commitments under them',
          sla.heads === 3 && sla.rows === 3 + 11,
          'heads ' + sla.heads + ', rows ' + sla.rows);
    check('AND THE ONE ROW THE SIGNED TABLE MERGES IS MERGED HERE TOO',
          sla.span === 1,
          'the alternative is printing the same sentence twice or ' +
          'inventing a response time the agreement does not give');
    check('the figures are the agreement\'s, punctuation included',
          /\u2265 99.5% monthly availability/.test(sla.text) &&
          /P1 \u2013 Critical/.test(sla.text) &&
          /30 minutes/.test(sla.text),
          sla.text.slice(0, 100));

    await page.click('#slaSheet', { position: { x: 8, y: 8 } });
    await page.waitForTimeout(400);
    check('and pressing the backdrop closes it',
          await page.evaluate(function () {
            return document.getElementById('slaSheet').hidden === true;
          }));

    // =====================================================================
    console.log('');
    console.log('  The messenger, signed in');
    // =====================================================================
    await page.click('#msgrBar');
    await page.waitForTimeout(900);
    const panel = await page.evaluate(function () {
      return {
        idHidden: document.getElementById('msgrIdWrap').hidden,
        subject: !document.getElementById('msgrSubjectWrap').hidden,
        clip: !document.getElementById('msgrClip').hidden,
        faq: document.querySelectorAll('#msgrFaq .faq-item').length,
        empty: (document.querySelector('#msgrList .msgr-empty') || {}).textContent || ''
      };
    });
    check('THERE IS NO EMPLOYEE ID BOX, so a message cannot be sent in ' +
          'somebody else\'s name',
          panel.idHidden === true,
          'the server takes the ID from the session token instead');
    check('a new query gets a subject box', panel.subject === true);
    check('and a paperclip, now that screenshots have somewhere to go',
          panel.clip === true);
    check('the FAQ came with the same round trip as the conversations',
          panel.faq > 0, String(panel.faq));
    check('and with nothing asked yet it says so',
          /Nothing yet/.test(panel.empty), panel.empty.slice(0, 60));

    await page.fill('#msgrSubject', 'VPN access');
    await page.fill('#msgrText', 'I cannot reach the VPN from home.');
    await page.click('#msgrSend');
    await page.waitForTimeout(2500);

    const sent = await page.evaluate(function () {
      return {
        threads: window.easMessenger.threads().length,
        open: !document.getElementById('msgrOne').hidden,
        title: document.getElementById('msgrOneTitle').textContent,
        bubbles: document.querySelectorAll('#msgrThread .bubble').length,
        mine: document.querySelectorAll('#msgrThread .bubble-mine').length,
        boxEmpty: document.getElementById('msgrText').value === '',
        subjectGone: document.getElementById('msgrSubjectWrap').hidden
      };
    });
    check('asking something opens the conversation it started',
          sent.threads === 1 && sent.open === true && sent.title === 'VPN access',
          JSON.stringify(sent));
    check('with their own words on their own side',
          sent.bubbles === 1 && sent.mine === 1,
          JSON.stringify([sent.bubbles, sent.mine]));
    check('the box is emptied, now the server has it', sent.boxEmpty === true);
    check('AND THE SUBJECT BOX GOES - a reply belongs to the subject it is ' +
          'already under',
          sent.subjectGone === true);

    // ---- the team answers, with a picture -------------------------------
    const mine = await call('GET', '/api/messages/mine', tAsker);
    const threadId = mine.body.threads[0].id;
    const replied = await call('POST', '/api/messages/reply', tTeam, {
      thread_id: threadId,
      text: 'Try the new client - see the picture.',
      images: [{ name: 'vpn.png', mime: 'image/png',
                 data: PNG.toString('base64') }]
    });
    check('an admin can answer it', replied.body && replied.body.ok === true,
          JSON.stringify(replied.body));

    await page.reload();
    await page.waitForSelector('#portalRoot:not([hidden])', { timeout: 20000 });
    await page.waitForTimeout(1500);
    check('THE CLOSED BAR GROWS A DOT, so a reply is noticed without ' +
          'opening anything',
          await page.evaluate(function () {
            return document.getElementById('msgrDot').hidden === false;
          }));

    await page.click('#msgrBar');
    await page.waitForTimeout(900);
    const list = await page.evaluate(function () {
      return {
        rows: document.querySelectorAll('.msgr-q').length,
        unread: document.querySelectorAll('.msgr-q.is-unread').length,
        peek: (document.querySelector('.msgr-q-peek') || {}).textContent || ''
      };
    });
    check('the list marks which query was answered', list.rows === 1 &&
          list.unread === 1, JSON.stringify(list));
    check('AND SAYS WHO SPOKE LAST, so four queries can be told apart ' +
          'without opening any of them',
          /Widget Test/.test(list.peek) && /new client/.test(list.peek),
          list.peek.slice(0, 80));

    await page.click('.msgr-q');
    await page.waitForTimeout(1800);
    const thread = await page.evaluate(function () {
      const img = document.querySelector('#msgrThread .bubble-shot img');
      return {
        bubbles: document.querySelectorAll('#msgrThread .bubble').length,
        theirs: document.querySelectorAll('#msgrThread .bubble-theirs').length,
        ready: document.querySelectorAll('#msgrThread .bubble-shot.is-ready').length,
        decoded: img ? img.naturalWidth : 0,
        dot: document.getElementById('msgrDot').hidden
      };
    });
    check('opening it shows both sides of the conversation',
          thread.bubbles === 2 && thread.theirs === 1, JSON.stringify(thread));
    check('THE SCREENSHOT THE TEAM ATTACHED ARRIVES IN THE BUBBLE',
          thread.ready === 1 && thread.decoded === 1,
          'ready ' + thread.ready + ', decoded ' + thread.decoded + 'px');
    check('and opening it is reading it, so the dot clears',
          thread.dot === true);

    const stillUnread = (await db.query(
      'SELECT unread_by_person FROM msg_thread WHERE thread_id = $1',
      [threadId]))[0];
    check('AND THE SERVER WAS TOLD, not just the screen',
          Number(stillUnread.unread_by_person) === 0,
          String(stillUnread.unread_by_person));

    // =====================================================================
    console.log('');
    console.log('  Signing out');
    // =====================================================================
    await page.click('#portalSignOut');
    await page.waitForSelector('#signinCard:not([hidden])', { timeout: 20000 });
    await page.waitForTimeout(900);

    const after = await page.evaluate(function () {
      return {
        slaGone: document.getElementById('slaFab').hidden,
        sheetShut: document.getElementById('slaSheet').hidden,
        msgrThere: !document.getElementById('msgr').hidden,
        threads: window.easMessenger.threads().length,
        signedIn: window.easMessenger.signedIn(),
        rows: document.querySelectorAll('.msgr-q').length,
        bubbles: document.querySelectorAll('#msgrThread .bubble').length,
        idBack: !document.getElementById('msgrIdWrap').hidden,
        clipGone: document.getElementById('msgrClip').hidden,
        dot: document.getElementById('msgrDot').hidden
      };
    });
    check('the SLA button goes, and its sheet with it',
          after.slaGone === true && after.sheetShut === true,
          JSON.stringify(after));
    check('AND THE PANEL IS EMPTIED - somebody else may be in front of this ' +
          'screen next',
          after.threads === 0 && after.rows === 0 && after.bubbles === 0,
          'a panel still holding the last person\'s conversations is ' +
          'showing them to whoever signs in after');
    check('the messenger stays, as the signed-out one',
          after.msgrThere === true && after.signedIn === false);
    check('with the employee ID box back and the paperclip gone',
          after.idBack === true && after.clipGone === true);
    check('and no unread dot left over', after.dot === true);

    // =====================================================================
    console.log('');
    console.log('  Nothing on fire');
    // =====================================================================
    const expected401 = errors.filter(function (e) {
      return /Failed to load resource.*401/.test(e);
    });
    check('the one deliberate call without a token came back 401',
          expected401.length === 1, JSON.stringify(expected401));
    const unexplained = errors.filter(function (e) {
      return !/Failed to load resource.*401/.test(e);
    });
    check('and the screen threw nothing else', unexplained.length === 0,
          JSON.stringify(unexplained.slice(0, 3)));
  } finally {
    await browser.close();
    await sweep();
  }

  check('nobody this file invented is left in the directory',
        (await db.query(
          "SELECT count(*)::int AS n FROM team WHERE designation = 'Fixture'"
        ))[0].n === 0);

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
